import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Ban } from "lucide-react";
import { api } from "../../lib/api";
import type { BatchResult, TudoActions } from "./use-tudo-actions";
import type { TudoCard } from "./tudo-model";
import { ensureTudoReadyLocale, tudoReadyLocaleLoaded } from "./tudo-ready-locale";
import { TudoSheetFrame } from "./TudoSheet";

/*
 * CANCELAR (ou RECUSAR) POR CANAL (07/11/2026). O caminho vem do modelo
 * (`cancelPathOf`), que espelha as recusas do servidor:
 *
 *  - iFood e 99Food (`partnerReject`/`partnerCancel`, 15/11/2026): o motivo e
 *    um da LISTA DO PARCEIRO (o servidor exige o codigo dos dois). Antes do
 *    aceite e "Recusar"; depois, o pedido sai da cozinha na hora e o parceiro
 *    confirma depois ("Cancelamento pedido ao iFood"). O texto da 99Food mora
 *    na parte preguicosa `tudoReady`; o do iFood segue na parte da secao.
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
  const partner =
    path?.kind === "partnerReject" || path?.kind === "partnerCancel" ? path.partner : null;
  const partnerCard = partner ? single : null;
  /*
   * A 99Food le o texto na parte preguicosa: a folha a pede ao abrir. Ate ela
   * chegar (ou se falhar) vale o texto neutro da secao, nunca a chave crua nem
   * o nome do iFood.
   */
  const ninetyNine =
    partner === "NINETYNINE_FOOD" ||
    (path?.kind === "blocked" &&
      path.reason === "requested" &&
      single?.order?.origin === "NINETYNINE_FOOD");
  const [readyTexts, setReadyTexts] = useState(tudoReadyLocaleLoaded);
  useEffect(() => {
    if (!ninetyNine || readyTexts) return undefined;
    let alive = true;
    ensureTudoReadyLocale().then(
      () => {
        if (alive) setReadyTexts(true);
      },
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, [ninetyNine, readyTexts]);
  const ninetyNineTexts = ninetyNine && readyTexts;
  const rejecting = cards.every((card) => card.stage === "new");
  const [reason, setReason] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [code, setCode] = useState<string | null>(null);
  const [sending, setSending] = useState(false);

  const reasonsQuery = useQuery({
    queryKey: ["channel-orders", "cancellation-reasons", partnerCard?.orderId ?? null],
    queryFn: () =>
      api.fetchChannelCancellationReasons(token as string, partnerCard?.orderId as string),
    enabled: Boolean(token && partnerCard?.orderId),
    staleTime: 60_000,
    retry: 1,
  });
  const partnerReasons = reasonsQuery.data ?? [];
  const partnerChoice = partnerReasons.find((entry) => entry.code === code) ?? null;
  const partnerReasonsTitle = !ninetyNine
    ? t("tudo.sheet.cancel.ifoodReasons")
    : ninetyNineTexts
      ? t("tudoReady.cancel.reasons.NINETYNINE_FOOD")
      : t("tudo.sheet.cancel.reason");

  const reasonText = partnerCard
    ? (partnerChoice?.description ?? "")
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
  const ready =
    !blocked && reasonText.length >= 3 && (!partnerCard || Boolean(code)) && cards.length > 0;

  const whatKey = (() => {
    if (!single) return rejecting ? "linkReject" : "void";
    switch (single.cancel.kind) {
      case "blocked":
        return single.cancel.reason;
      // O iFood segue com as chaves da parte da secao (`ifoodReject`,
      // `ifoodCancel`); a 99Food le `tudoReady.cancel.what.<kind>`.
      case "partnerReject":
        return ninetyNine ? "partnerReject" : "ifoodReject";
      case "partnerCancel":
        return ninetyNine ? "partnerCancel" : "ifoodCancel";
      default:
        return single.cancel.kind;
    }
  })();
  const whatText = !ninetyNine
    ? t(`tudo.sheet.cancel.what.${whatKey}`)
    : ninetyNineTexts
      ? t(`tudoReady.cancel.what.${whatKey}.NINETYNINE_FOOD`)
      : null;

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
          const result = await actions.cancel(cards, reasonText, partnerCard ? code : null);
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
      {whatText ? (
        <p className="tudo-callout" data-tone={blocked ? "warn" : undefined}>
          {whatText}
        </p>
      ) : null}
      {blocked ? null : partnerCard ? (
        <section className="tudo-sec">
          <h3>{partnerReasonsTitle}</h3>
          {reasonsQuery.isLoading ? (
            <p className="tudo-muted" role="status">
              {!ninetyNine
                ? t("tudo.sheet.cancel.ifoodLoading")
                : ninetyNineTexts
                  ? t("tudoReady.cancel.loading.NINETYNINE_FOOD")
                  : t("tudo.card.working")}
            </p>
          ) : reasonsQuery.isError ? (
            <p className="tudo-muted" data-tone="danger" role="alert">
              {!ninetyNine
                ? t("tudo.sheet.cancel.ifoodFailed")
                : ninetyNineTexts
                  ? t("tudoReady.cancel.failed.NINETYNINE_FOOD")
                  : t("tudo.sheet.failedGeneric")}{" "}
              <button type="button" className="tudo-link" onClick={() => void reasonsQuery.refetch()}>
                {t("tudo.sheet.cancel.ifoodRetry")}
              </button>
            </p>
          ) : (
            <div className="tudo-choices" role="radiogroup" aria-label={partnerReasonsTitle}>
              {partnerReasons.map((entry) => (
                <label key={entry.code} className="tudo-choice" data-checked={entry.code === code ? "" : undefined}>
                  <input
                    type="radio"
                    name="tudo-partner-reason"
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
