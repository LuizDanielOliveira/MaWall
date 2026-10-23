import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ExternalLink,
  MessageCircle,
  Printer,
  ReceiptText,
} from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTranslation } from "react-i18next";
import { useAuth } from "../../../auth/use-auth";
import { usePermissions } from "../../../auth/permissions";
import {
  fiscalGestureKey,
  readBillFiscalDocument,
  readNfceDanfe,
  recordFiscalRecipient,
  reissueFiscalDocument,
  type FiscalDocumentView,
} from "../../../lib/fiscal-api";
import { PrintButton } from "../../documents/PrintButton";
import { useStoreQr } from "../storefront/store-qr";
import { fiscalErrorMessage } from "./fiscal-view";
import { FiscalDocumentEmail } from "./FiscalDocumentEmail";
import { FiscalProviderDanfe } from "./FiscalProviderDanfe";
import {
  alreadyPrintedHere,
  autoPrintEnabled,
  isValidTaxId,
  normalizeTaxId,
  rememberPrinted,
  originalDanfeUrl,
  setAutoPrintEnabled,
  whatsappShareUrl,
} from "./nfce-device";
import "./fiscal-bill-strip.css";

type Props = {
  billId: string;
  /** A situacao da conta (`OPEN`, `PAID`, `CLOSED`, `CANCELLED`...). */
  billStatus: string;
  /** Blocks financial closing while a recipient change has not been saved. */
  onRecipientDraftChange?: (pending: boolean) => void;
  /** The enclosing checkout is confirming its financial close. */
  recipientDisabled?: boolean;
};

/** Depois de fechar, a tela pergunta pela nota a cada 2,5 s por ate 3 min. */
const POLL_MS = 2_500;
const POLL_WINDOW_MS = 3 * 60_000;
const WAITING = new Set(["PENDING", "PROCESSING"]);
const PRINTABLE = new Set(["AUTHORIZED", "CONTINGENCY"]);
const CLOSED = new Set(["CLOSED"]);

/*
 * A NOTA FISCAL DENTRO DA CONTA (nota fiscal F5), em todo lugar onde a venda
 * fecha: o caixa (Contas), a mesa e o balcao.
 *
 *  - ANTES de fechar: o "CPF na nota?" opcional (a nota de entrega exige);
 *  - DEPOIS de fechar: "emitindo..." ate a SEFAZ responder, e entao a nota
 *    autorizada com o QR, IMPRIMIR (abre sozinho uma vez neste aparelho, com
 *    a impressao automatica ligada), reimprimir, abrir a nota e mandar pelo
 *    WhatsApp;
 *  - em CONTINGENCIA a impressao abre sempre (o papel e obrigatorio);
 *  - RECUSADA: o motivo em portugues e "Emitir de novo".
 *
 * Com a nota desligada na filial, nada aparece.
 *
 * Comentario sem acento de proposito (catraca de i18n).
 */
export function FiscalBillStrip({
  billId,
  billStatus,
  onRecipientDraftChange,
  recipientDisabled = false,
}: Props) {
  const { t } = useTranslation();
  const { token } = useAuth();
  const { can } = usePermissions();
  const baseId = useId();
  const queryClient = useQueryClient();
  const closed = CLOSED.has(billStatus);
  const [pollWindow, setPollWindow] = useState(() => ({
    billId,
    closed,
    at: Date.now(),
  }));
  if (pollWindow.billId !== billId || pollWindow.closed !== closed) {
    setPollWindow({ billId, closed, at: Date.now() });
  }
  const closedAt = pollWindow.at;
  const [taxId, setTaxId] = useState("");
  const [taxIdTouched, setTaxIdTouched] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [autoPrint, setAutoPrint] = useState(autoPrintEnabled);
  const [autoOpenId, setAutoOpenId] = useState<string | null>(null);
  const autoHandled = useRef<string | null>(null);
  const queryKey = ["fiscal", "bill", billId] as const;

  const query = useQuery({
    queryKey,
    enabled: Boolean(token) && billStatus !== "CANCELLED",
    queryFn: ({ signal }) =>
      readBillFiscalDocument(token as string, billId, signal),
    refetchInterval: (state) => {
      const data = state.state.data;
      if (!data?.enabled || !closed) return false;
      if (Date.now() - closedAt > POLL_WINDOW_MS) return false;
      const current = data.current;
      return !current ||
        WAITING.has(current.status) ||
        (current.status === "AUTHORIZED" && !current.xmlStored) ||
        (current.status === "CONTINGENCY" &&
          !originalDanfeUrl(current.danfeUrl))
        ? POLL_MS
        : false;
    },
  });
  const current = query.data?.current ?? null;

  // A impressao automatica: uma vez por nota neste aparelho; a contingencia
  // abre sempre (o papel e obrigatorio), mesmo com o automatico desligado.
  useEffect(() => {
    if (
      !current ||
      !closed ||
      current.status !== "AUTHORIZED" ||
      !current.xmlStored
    )
      return;
    if (autoHandled.current === current.id) return;
    autoHandled.current = current.id;
    if (autoPrint && !alreadyPrintedHere(current.id)) {
      setAutoOpenId(current.id);
    }
  }, [current, closed, autoPrint]);

  const recipient = useMutation({
    mutationFn: (value: string) =>
      recordFiscalRecipient(
        token as string,
        billId,
        value,
        fiscalGestureKey("recipient"),
      ),
    onSuccess: (data) => {
      queryClient.setQueryData(queryKey, data);
      setTaxId("");
      setTaxIdTouched(false);
      setNotice(t("fiscal.bill.recipientSaved"));
    },
    onError: (error) =>
      setNotice(fiscalErrorMessage(error, t, t("fiscal.bill.failed"))),
  });

  const reissue = useMutation({
    mutationFn: () => reissueFiscalDocument(token as string, billId),
    onSuccess: () => {
      setNotice(t("fiscal.bill.reissued"));
      void queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) =>
      setNotice(fiscalErrorMessage(error, t, t("fiscal.bill.failed"))),
  });

  const recipientDraft =
    Boolean(query.data?.enabled) &&
    !closed &&
    (Boolean(taxId.trim()) || recipient.isPending);
  useEffect(() => {
    onRecipientDraftChange?.(recipientDraft);
  }, [recipientDraft, onRecipientDraftChange]);
  useEffect(
    () => () => onRecipientDraftChange?.(false),
    [onRecipientDraftChange],
  );

  if (query.isError && !query.data && billStatus !== "CANCELLED") {
    return (
      <section className="fbs" aria-label={t("fiscal.bill.title")}>
        <p role="alert">
          {fiscalErrorMessage(query.error, t, t("fiscal.bill.loadFailed"))}
        </p>
        <button
          type="button"
          className="fbs__btn"
          disabled={query.isFetching}
          onClick={() => void query.refetch()}
        >
          {t("fiscal.bill.retry")}
        </button>
      </section>
    );
  }
  if (!query.data?.enabled || billStatus === "CANCELLED") return null;

  // Antes de fechar sempre; depois, so enquanto a nota espera o CPF (a
  // entrega) ou foi recusada. Fechada e sem nota ainda, ela ja esta a
  // caminho da SEFAZ e o CPF nao entraria mais.
  const showRecipient = closed
    ? current !== null &&
      (current.status === "PENDING" || current.status === "REJECTED")
    : !current || current.status === "PENDING" || current.status === "REJECTED";
  const taxIdValid = isValidTaxId(taxId);

  function submitRecipient(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setTaxIdTouched(true);
    if (!taxIdValid || recipient.isPending || recipientDisabled) return;
    recipient.mutate(normalizeTaxId(taxId));
  }

  return (
    <section
      className="fbs"
      aria-labelledby={`${baseId}-title`}
      data-fiscal-status={current?.status ?? (closed ? "WAITING" : "NONE")}
    >
      <header className="fbs__head">
        <ReceiptText size={16} aria-hidden="true" />
        <h4 id={`${baseId}-title`}>{t("fiscal.bill.title")}</h4>
        {current?.environment === "HOMOLOGACAO" ? (
          <span className="fbs__chip">{t("fiscal.bill.test")}</span>
        ) : null}
      </header>

      {current?.recipient ? (
        <p className="fbs__line">
          {t("fiscal.bill.recipient", {
            kind: current.recipient.kind,
            value: current.recipient.display,
          })}
        </p>
      ) : null}

      {showRecipient && can("bill.payment.register") ? (
        <form className="fbs__cpf" noValidate onSubmit={submitRecipient}>
          <label className="fbs__label" htmlFor={`${baseId}-cpf`}>
            {t("fiscal.bill.recipientLabel")}
          </label>
          <div className="fbs__row">
            <input
              id={`${baseId}-cpf`}
              inputMode="numeric"
              autoComplete="off"
              maxLength={18}
              disabled={recipientDisabled || recipient.isPending}
              value={taxId}
              aria-invalid={taxIdTouched && !taxIdValid ? true : undefined}
              aria-describedby={`${baseId}-cpf-hint`}
              onChange={(event) => setTaxId(event.target.value)}
              onBlur={() => setTaxIdTouched(true)}
            />
            <button
              type="submit"
              className="fbs__btn"
              disabled={!taxId || recipient.isPending || recipientDisabled}
            >
              {t("fiscal.bill.recipientSave")}
            </button>
          </div>
          <small id={`${baseId}-cpf-hint`} className="fbs__hint">
            {taxIdTouched && taxId && !taxIdValid
              ? t("fiscal.bill.recipientInvalid")
              : t("fiscal.bill.recipientHint")}
          </small>
        </form>
      ) : null}

      {closed ? (
        <FiscalBillOutcome
          document={current}
          timedOut={!current && Date.now() - closedAt > POLL_WINDOW_MS}
          autoOpenId={autoOpenId}
          onReissue={() => reissue.mutate()}
          reissuing={reissue.isPending}
          canReissue={can("bill.payment.reverse")}
          emailToken={token && can("bill.view") ? token : null}
        />
      ) : null}

      {closed ? (
        <label className="fbs__auto">
          <input
            type="checkbox"
            checked={autoPrint}
            onChange={(event) => {
              setAutoPrint(event.target.checked);
              setAutoPrintEnabled(event.target.checked);
            }}
          />
          {t("fiscal.bill.autoPrint")}
        </label>
      ) : null}

      {notice ? (
        <p className="fbs__notice" role="status">
          {notice}
        </p>
      ) : null}
    </section>
  );
}

function FiscalBillOutcome({
  document,
  timedOut,
  autoOpenId,
  onReissue,
  reissuing,
  canReissue,
  emailToken,
}: {
  document: FiscalDocumentView | null;
  timedOut: boolean;
  autoOpenId: string | null;
  onReissue: () => void;
  reissuing: boolean;
  canReissue: boolean;
  emailToken: string | null;
}) {
  const { t } = useTranslation();
  const qr = useStoreQr(
    document && PRINTABLE.has(document.status) ? document.qrCodeUrl : null,
  );

  if (!document || WAITING.has(document.status)) {
    return (
      <p className="fbs__line is-waiting" role="status">
        {timedOut ? t("fiscal.bill.slow") : t("fiscal.bill.issuing")}
      </p>
    );
  }

  if (document.status === "REJECTED" || document.status === "DENIED") {
    return (
      <div className="fbs__outcome is-error" role="alert">
        <p className="fbs__line">
          {t(`fiscal.bill.status.${document.status}`)}
          {document.statusMessage ? `: ${document.statusMessage}` : ""}
        </p>
        {document.status === "REJECTED" && canReissue ? (
          <button
            type="button"
            className="fbs__btn"
            disabled={reissuing}
            onClick={onReissue}
          >
            {t("fiscal.bill.reissue")}
          </button>
        ) : null}
      </div>
    );
  }

  if (!PRINTABLE.has(document.status)) {
    return (
      <p className="fbs__line">{t(`fiscal.bill.status.${document.status}`)}</p>
    );
  }

  const link = document.danfeUrl ?? document.qrCodeUrl;
  return (
    <div className="fbs__outcome is-ok">
      <div className="fbs__ok">
        {qr ? (
          <img
            className="fbs__qr"
            src={qr}
            alt={t("fiscal.danfe.qrAlt")}
            width={112}
            height={112}
          />
        ) : null}
        <div className="fbs__ok-copy">
          <p className="fbs__line">
            <strong>
              {t(`fiscal.bill.status.${document.status}`, {
                number: document.number ?? "-",
              })}
            </strong>
          </p>
          {document.status === "CONTINGENCY" ? (
            <p className="fbs__hint">{t("fiscal.bill.contingencyHint")}</p>
          ) : null}
          <div className="fbs__actions">
            {document.status === "AUTHORIZED" && document.xmlStored ? (
              <PrintButton
                load={(token) => readNfceDanfe(token, document.id)}
                escposPath={`nfce/${document.id}`}
                reference={{ type: "fiscal-document", id: document.id }}
                permission="document.print_bill"
                autoOpen={autoOpenId === document.id}
                label={t("fiscal.bill.print")}
                icon={<Printer size={16} aria-hidden="true" />}
                className="fbs__btn is-primary"
                onClosed={({ impresso }) => {
                  if (impresso) rememberPrinted(document.id);
                }}
              />
            ) : (
              <FiscalProviderDanfe
                key={document.id}
                documentId={document.id}
                url={document.danfeUrl}
              />
            )}
            {link ? (
              <a
                className="fbs__btn"
                href={whatsappShareUrl(t("fiscal.bill.whatsappText", { link }))}
                target="_blank"
                rel="noopener noreferrer"
              >
                <MessageCircle size={16} aria-hidden="true" />
                {t("fiscal.bill.whatsapp")}
              </a>
            ) : null}
            {emailToken && document.status === "AUTHORIZED" ? (
              <FiscalDocumentEmail
                token={emailToken}
                documentId={document.id}
              />
            ) : null}
            {link ? (
              <a
                className="fbs__btn is-quiet"
                href={link}
                target="_blank"
                rel="noopener noreferrer"
              >
                <ExternalLink size={14} aria-hidden="true" />
                {t("fiscal.bill.open")}
              </a>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
