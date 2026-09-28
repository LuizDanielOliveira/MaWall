import {
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useTranslation } from "react-i18next";
import { MAX_MONEY_INPUT_CENTS } from "@restaurant-os/money-core";
import {
  formatCurrency,
  moneyInputErrorKey,
  parseMoneyInput,
} from "../../../ui/formatters";
import {
  correctRunCount,
  type RunCountCorrectionBody,
  type RunReceiptProjection,
} from "./run-receipt-api";
import {
  correctionFailure,
  createCorrectionAttempts,
} from "./run-receipt-correction";

/**
 * "CORRIGIR CONTAGEM" (Entregas V3 6.5, FIN03) — o formulario inline do
 * recibo, no mesmo chunk sob demanda (nada disto entra na abertura de
 * `/app/delivery` nem de `/app/cash`).
 *
 * O QUE ELE FAZ: manda UMA correcao — o valor que devia ter sido contado, o
 * motivo e a revisao que o operador esta vendo — com a versao da corrida no
 * `If-Match` e a chave do GESTO. A resposta nova vira uma revisao na linha do
 * tempo (o R1 continua como foi gravado): o recibo e relido.
 *
 * O QUE ELE NAO FAZ: nao calcula a diferenca (o servidor mede contra o
 * esperado da revisao cabeca), nao move dinheiro (o ajuste da gaveta e do
 * caixa) e nunca reenvia sozinho. Resposta incerta: o recibo e relido, os
 * campos ficam presos ao que foi enviado e "Conferir envio" repete a MESMA
 * chave com o MESMO corpo — o servidor devolve a correcao que ja gravou, ou
 * grava agora.
 */

type SentCorrection = {
  body: RunCountCorrectionBody;
  version: number;
  key: string;
};

type Notice = { tone: "ok" | "warn" | "error"; text: string };

export function RunCountCorrection({
  token,
  projection,
  onChanged,
}: {
  token: string;
  projection: RunReceiptProjection;
  /** Rele o recibo (sucesso, recusa por recibo velho ou incerteza). */
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const headingId = useId();
  const formId = useId();
  const countedId = useId();
  const reasonId = useId();
  const [attempts] = useState(() => createCorrectionAttempts());
  // Trava SINCRONA do gesto: dois toques antes do re-render fazem um envio.
  const inFlight = useRef(false);
  const sent = useRef<SentCorrection | null>(null);
  const openRef = useRef<HTMLButtonElement>(null);
  const countedRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [countedText, setCountedText] = useState("");
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState<"idle" | "sending" | "uncertain">(
    "idle",
  );
  const [notice, setNotice] = useState<Notice | null>(null);
  const focusOpenButton = useRef(false);

  const runId = projection.run.id;
  const { custody } = projection.current;
  const locked = status !== "idle";
  const parsed =
    countedText.trim().length > 0
      ? parseMoneyInput(countedText, {
          minCents: 0,
          maxCents: MAX_MONEY_INPUT_CENTS,
        })
      : null;
  const reasonOk = reason.trim().length >= 3;
  const ready = !locked && parsed?.ok === true && reasonOk;

  useEffect(() => {
    if (open) countedRef.current?.focus({ preventScroll: true });
    else if (focusOpenButton.current) {
      focusOpenButton.current = false;
      openRef.current?.focus({ preventScroll: true });
    }
  }, [open]);

  const reset = () => {
    setCountedText("");
    setReason("");
    setStatus("idle");
    focusOpenButton.current = true;
    setOpen(false);
  };

  const send = async (request: SentCorrection) => {
    if (inFlight.current) return;
    inFlight.current = true;
    sent.current = request;
    setStatus("sending");
    setNotice(null);
    try {
      const result = await correctRunCount(token, runId, request.body, {
        version: request.version,
        idempotencyKey: request.key,
      });
      attempts.settle(runId);
      sent.current = null;
      reset();
      setNotice({
        tone: "ok",
        text: t("runReceipt.correction.done", { seq: result.seq }),
      });
      onChanged();
    } catch (error) {
      const failure = correctionFailure(error);
      if (failure.kind === "uncertain") {
        // A chave continua aberta: "Conferir envio" repete o MESMO pedido.
        setStatus("uncertain");
        setNotice({ tone: "warn", text: t("runReceipt.correction.uncertain") });
        onChanged();
        return;
      }
      // Recusa nomeada: o gesto fechou, o proximo toque e outro.
      attempts.settle(runId);
      sent.current = null;
      setStatus("idle");
      setNotice({
        tone: "error",
        text:
          failure.kind === "refused"
            ? (failure.message ?? t("runReceipt.correction.failure.refused"))
            : t(`runReceipt.correction.failure.${failure.kind}`),
      });
      if (failure.kind === "stale") onChanged();
    } finally {
      inFlight.current = false;
    }
  };

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const baseReceiptId = projection.current.receiptId;
    if (!ready || parsed?.ok !== true || baseReceiptId === null) return;
    void send({
      body: {
        countedCashCents: parsed.cents,
        reason: reason.trim(),
        baseReceiptId,
      },
      version: projection.run.version,
      key: attempts.key(runId),
    });
  };

  const recheck = () => {
    if (sent.current) void send(sent.current);
  };

  const cancel = () => {
    // Desistir de uma resposta incerta e seguro: se ela gravou, o recibo
    // relido ja mostra; uma correcao nova sobre a revisao velha levaria 409.
    attempts.settle(runId);
    sent.current = null;
    setNotice(null);
    reset();
  };

  return (
    <section
      className="rr-section rr-correction"
      data-section="correction"
      aria-labelledby={headingId}
    >
      <h4 id={headingId}>{t("runReceipt.correction.title")}</h4>
      {open ? (
        <form
          id={formId}
          className="rr-correction-form"
          onSubmit={submit}
          noValidate
          aria-busy={status === "sending"}
        >
          <p className="rr-tag">{t("runReceipt.correction.intro")}</p>
          <dl className="rr-rows">
            <div data-row="correction-expected">
              <dt>{t("runReceipt.custody.expected")}</dt>
              <dd>
                {custody.expectedCashCents === null ? (
                  <span>{t("runReceipt.custody.expectedUnknown")}</span>
                ) : (
                  <b>{formatCurrency(custody.expectedCashCents)}</b>
                )}
              </dd>
            </div>
            <div data-row="correction-current">
              <dt>{t("runReceipt.correction.current")}</dt>
              <dd>
                {custody.count?.countedCashCents == null ? (
                  <span>{t("runReceipt.custody.nothingInCash")}</span>
                ) : (
                  <b>{formatCurrency(custody.count.countedCashCents)}</b>
                )}
              </dd>
            </div>
          </dl>
          <label className="rr-field" htmlFor={countedId}>
            <span>{t("runReceipt.correction.counted")}</span>
            <input
              id={countedId}
              ref={countedRef}
              inputMode="decimal"
              autoComplete="off"
              value={countedText}
              readOnly={locked}
              aria-invalid={countedText.length > 0 && parsed?.ok === false}
              onChange={(event) =>
                setCountedText(event.target.value.slice(0, 64))
              }
            />
            {countedText.length > 0 && parsed?.ok === false && (
              <small role="alert">{t(moneyInputErrorKey(parsed.code))}</small>
            )}
          </label>
          <label className="rr-field" htmlFor={reasonId}>
            <span>{t("runReceipt.correction.reason")}</span>
            <input
              id={reasonId}
              value={reason}
              maxLength={300}
              readOnly={locked}
              placeholder={t("runReceipt.correction.reasonPlaceholder")}
              onChange={(event) => setReason(event.target.value)}
            />
            <small>{t("runReceipt.correction.reasonHint")}</small>
          </label>
          <p className="rr-tag">{t("runReceipt.correction.serverDifference")}</p>
          <div className="rr-correction-actions">
            {status === "uncertain" ? (
              <button
                type="button"
                className="rr-btn"
                data-variant="primary"
                onClick={recheck}
              >
                {t("runReceipt.correction.check")}
              </button>
            ) : (
              <button
                type="submit"
                className="rr-btn"
                data-variant="primary"
                disabled={!ready}
              >
                {status === "sending"
                  ? t("runReceipt.correction.sending")
                  : t("runReceipt.correction.submit")}
              </button>
            )}
            <button
              type="button"
              className="rr-btn"
              disabled={status === "sending"}
              onClick={cancel}
            >
              {t("runReceipt.correction.cancel")}
            </button>
          </div>
        </form>
      ) : (
        <button
          ref={openRef}
          type="button"
          className="rr-btn"
          aria-expanded={false}
          onClick={() => {
            setNotice(null);
            setOpen(true);
          }}
        >
          {t("runReceipt.correction.open")}
        </button>
      )}
      {notice && (
        <p
          className="rr-correction-notice"
          data-tone={notice.tone}
          role={notice.tone === "error" ? "alert" : "status"}
        >
          {notice.text}
        </p>
      )}
    </section>
  );
}
