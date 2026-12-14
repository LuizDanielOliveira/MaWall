import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Ban } from "lucide-react";
import { api } from "../../lib/api";
import type { BatchResult, TudoActions } from "./use-tudo-actions";
import type { TudoCard } from "./tudo-model";
import { TudoSheetFrame } from "./TudoSheet";

/*
 * CANCELAR (ou RECUSAR) POR CANAL (07/11/2026). O caminho vem do modelo
 * (`cancelPathOf`), que espelha as recusas do servidor:
 *
 *  - iFood: o motivo e um da LISTA DO IFOOD (o codigo e obrigatorio la). Antes
 *    do aceite e "Recusar"; depois, o pedido sai da cozinha na hora e o iFood
 *    confirma depois ("Cancelamento pedido ao iFood").
 *  - Link na caixa de entrada: "Recusar" (o estorno do online e automatico).
 *  - Casa e link ja aceito: o cancelamento do #506. Se a entrega ja saiu, sao
 *    dois gestos: tirar do motoboy (combinando a volta da comida) e depois
 *    cancelar -- cada um com o proprio resultado na tela.
 *  - Mesa e conta com pagamento: a folha diz onde se faz, com o botao.
 */

const HOUSE_REASONS = ["customer", "missing", "area", "duplicate", "closing"] as const;

export function TudoCancelSheet({
  token,
  cards,
  actions,
  onDone,
  onResult,
  onOpenTable,
  onOpenBilling,
  onRemoveFromCourier,
  onClose,
}: {
  token: string | null;
  cards: readonly TudoCard[];
  actions: TudoActions;
  onDone: (text: string) => void;
  onResult: (result: BatchResult) => void;
  onOpenTable: ((card: TudoCard) => void) | null;
  onOpenBilling: () => void;
  /** Abre o "Tirar do motoboy" deste pedido; `null` sem a permissao de atribuir. */
  onRemoveFromCourier: ((card: TudoCard) => void) | null;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const single = cards.length === 1 ? cards[0] : null;
  const path = single?.cancel ?? null;
  const ifood =
    single && (single.cancel.kind === "ifoodReject" || single.cancel.kind === "ifoodCancel")
      ? single
      : null;
  const rejecting = cards.every((card) => card.stage === "new");
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const reasonsQuery = useQuery({
    queryKey: ["channel-orders", "cancellation-reasons", ifood?.orderId ?? null],
    queryFn: () => api.fetchChannelCancellationReasons(token as string, ifood?.orderId as string),
    enabled: Boolean(token && ifood?.orderId),
    staleTime: 60_000,
    retry: 1,
  });
  const ifoodReasons = reasonsQuery.data ?? [];
  const ifoodChoice = ifoodReasons.find((entry) => entry.code === code) ?? null;

  const reasonText = ifood
    ? (ifoodChoice?.description ?? "")
    : reason === "other"
      ? other.trim()
      : reason
        ? t(`tudo.sheet.cancel.reasons.${reason}`)
        : "";

  const title = rejecting
    ? cards.length > 1
      ? t("tudo.sheet.cancel.rejectTitleMany", { count: cards.length })
      : t("tudo.sheet.cancel.rejectTitle")
    : cards.length > 1
      ? t("tudo.sheet.cancel.titleMany", { count: cards.length })
      : t("tudo.sheet.cancel.title");

  const blocked =
    single &&
    (path?.kind === "blocked" || path?.kind === "table" || path?.kind === "leftStore")
      ? path
      : null;
  const ready = !blocked && reasonText.length >= 3 && (!ifood || Boolean(code)) && cards.length > 0;

  const whatKey = (() => {
    if (!single) return rejecting ? "linkReject" : "void";
    switch (single.cancel.kind) {
      case "blocked":
        return single.cancel.reason;
      default:
        return single.cancel.kind;
    }
  })();

  const goLabel = rejecting
    ? cards.length > 1
      ? t("tudo.sheet.cancel.goRejectMany", { count: cards.length })
      : t("tudo.sheet.cancel.goReject")
    : cards.length > 1
      ? t("tudo.sheet.cancel.goMany", { count: cards.length })
      : t("tudo.sheet.cancel.go");

  const footer = blocked ? (
    <div className="tudo-sheet-actions">
      {blocked.kind === "leftStore" && single && onRemoveFromCourier ? (
        <button
          type="button"
          className="tudo-btn"
          data-variant="primary"
          data-grow=""
          onClick={() => onRemoveFromCourier(single)}
        >
          {t("tudo.sheet.cancel.removeFirst")}
        </button>
      ) : blocked.kind === "table" && single && onOpenTable ? (
        <button type="button" className="tudo-btn" data-variant="primary" data-grow="" onClick={() => onOpenTable(single)}>
          {t("tudo.sheet.cancel.openTable")}
        </button>
      ) : blocked.kind === "blocked" && blocked.reason === "paid" ? (
        <button type="button" className="tudo-btn" data-variant="primary" data-grow="" onClick={onOpenBilling}>
          {t("tudo.sheet.cancel.openBilling")}
        </button>
      ) : null}
      <button type="button" className="tudo-btn" data-variant="ghost" onClick={onClose}>
        {t("tudo.sheet.close")}
      </button>
    </div>
  ) : (
    <div className="tudo-sheet-actions">
      <button
        type="button"
        className="tudo-btn"
        data-variant="danger"
        data-grow=""
        disabled={!ready || sending}
        onClick={async () => {
          setSending(true);
          const result = await actions.cancel(cards, reasonText, ifood ? code : null);
          setSending(false);
          if (result.failures.length === 0) {
            onDone(rejecting ? t("tudo.sheet.cancel.doneRejected") : t("tudo.sheet.cancel.done"));
          } else {
            onResult(result);
          }
        }}
      >
        <Ban size={17} aria-hidden="true" />
        {sending ? t("tudo.card.working") : goLabel}
      </button>
      <button type="button" className="tudo-btn" data-variant="ghost" onClick={onClose}>
        {t("tudo.sheet.keep")}
      </button>
    </div>
  );

  return (
    <TudoSheetFrame
      title={title}
      subtitle={single ? single.name : undefined}
      onClose={onClose}
      footer={footer}
    >
      <p className="tudo-callout" data-tone={blocked ? "warn" : undefined}>
        {t(`tudo.sheet.cancel.what.${whatKey}`)}
      </p>
      {blocked ? null : ifood ? (
        <section className="tudo-sec">
          <h3>{t("tudo.sheet.cancel.ifoodReasons")}</h3>
          {reasonsQuery.isLoading ? (
            <p className="tudo-muted" role="status">
              {t("tudo.sheet.cancel.ifoodLoading")}
            </p>
          ) : reasonsQuery.isError ? (
            <p className="tudo-muted" data-tone="danger" role="alert">
              {t("tudo.sheet.cancel.ifoodFailed")}{" "}
              <button type="button" className="tudo-link" onClick={() => void reasonsQuery.refetch()}>
                {t("tudo.sheet.cancel.ifoodRetry")}
              </button>
            </p>
          ) : (
            <div className="tudo-choices" role="radiogroup" aria-label={t("tudo.sheet.cancel.ifoodReasons")}>
              {ifoodReasons.map((entry) => (
                <label key={entry.code} className="tudo-choice" data-checked={entry.code === code ? "" : undefined}>
                  <input
                    type="radio"
                    name="tudo-ifood-reason"
                    checked={entry.code === code}
                    onChange={() => setCode(entry.code)}
                  />
                  <span className="tudo-choice-text">
                    <b>{entry.description}</b>
                  </span>
                </label>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="tudo-sec">
          <h3>{t("tudo.sheet.cancel.reason")}</h3>
          <div className="tudo-chips" role="radiogroup" aria-label={t("tudo.sheet.cancel.reason")}>
            {HOUSE_REASONS.map((entry) => (
              <button
                key={entry}
                type="button"
                role="radio"
                aria-checked={reason === entry}
                className="tudo-chip"
                onClick={() => setReason(entry)}
              >
                {t(`tudo.sheet.cancel.reasons.${entry}`)}
              </button>
            ))}
            <button
              type="button"
              role="radio"
              aria-checked={reason === "other"}
              className="tudo-chip"
              onClick={() => setReason("other")}
            >
              {t("tudo.sheet.other")}
            </button>
          </div>
          {reason === "other" ? (
            <textarea
              className="tudo-input"
              rows={2}
              maxLength={200}
              autoFocus
              value={other}
              placeholder={t("tudo.sheet.otherPlaceholder")}
              aria-label={t("tudo.sheet.other")}
              onChange={(event) => setOther(event.target.value)}
            />
          ) : null}
          {reason === "other" && other.trim().length > 0 && other.trim().length < 3 ? (
            <p className="tudo-muted" data-tone="danger">
              {t("tudo.sheet.reasonShort")}
            </p>
          ) : null}
        </section>
      )}
    </TudoSheetFrame>
  );
}
