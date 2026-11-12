import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { X } from "lucide-react";
import type { PublicOrderTicket } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import { formatElapsed } from "../../ui/formatters";
import {
  CHANNEL_LABEL,
  PAYMENT_LABEL,
  addressIsShaky,
  cashLineOf,
  deliveryMetaOf,
  noticeHrefOf,
  repeatCount,
} from "../../features/commerce/public-ticket-facts";
import {
  useStorefrontTicketActions,
  type StorefrontAcceptResult,
} from "../../features/commerce/use-storefront-ticket-actions";
import { OrderOriginBadge } from "./OrderOriginBadge";
import { ticketLinkPaymentStamp, ticketLinkStampText } from "./link-payment";
// O texto do modo ticket (`orders.ticketSheet.*`) mora na parte da rota.
import "./orders-queue-locale";
import {
  formatOrderMoney,
  formatOrderTime,
  formatScheduleWhen,
} from "./orders.utils";

/**
 * A COMANDA E A ACAO DE UM PEDIDO DO LINK QUE AINDA NAO E PEDIDO (Onda 2,
 * modo ticket; prototipo `lj-novo`, `loja-dinheiro`, `loja-agendado`,
 * `loja-recusar`).
 *
 * COMPONENTE PROPRIO, NUNCA UM PEDIDO FALSO (decisao D1). O ticket nao tem
 * conta, comanda, codigo nem id de pedido; vesti-lo de `Order` para caber no
 * detalhe acionaria comandos de pedido sobre algo que nao existe. Aqui ele e
 * desenhado com as MESMAS classes da folha do pedido (papel a esquerda, acao
 * a direita): nenhuma regra de CSS nova.
 *
 * A DECISAO E A MESMA CHAMADA DA CAIXA (`use-storefront-ticket-actions.ts`):
 * mesma autoridade reconferida no clique, mesmas invalidacoes, mesma trava de
 * clique duplo (o botao fica desabilitado enquanto a chamada vai). Os fatos
 * (troco, endereco duvidoso, reincidencia, pagamento) saem do mesmo modulo
 * puro da caixa (`public-ticket-facts.ts`).
 *
 * O RETORNO MORA NO PROPRIO ELEMENTO: o erro fica numa linha da coluna ate o
 * operador dispensar; o aceite troca a selecao para o pedido que nasceu.
 * Nada de toast.
 */
export function StorefrontTicketSheet({
  token,
  ticket,
  scheduled,
  canReview,
  storeSlug,
  now,
  onClose,
  onAccepted,
  failure,
  onFailure,
}: {
  token: string | null;
  ticket: PublicOrderTicket;
  /** Veio da fila de AGENDADOS: o servidor recusa o aceite antes da janela. */
  scheduled: boolean;
  canReview: boolean;
  storeSlug?: string | null;
  now: number;
  onClose: () => void;
  /** O ticket virou pedido: a tela abre o pedido novo. */
  onAccepted: (input: {
    result: StorefrontAcceptResult;
    ticket: PublicOrderTicket;
  }) => void;
  /**
   * A falha da decisao DESTE ticket. Mora na Central, por id do ticket, e nao
   * aqui: a resposta pode chegar depois de o operador trocar de ticket ou
   * fechar a coluna (o componente ja desmontou), e a falha nao pode sumir.
   */
  failure: string | null;
  /** Guarda (ou limpa, com `null`) a falha deste ticket na Central. */
  onFailure: (text: string | null) => void;
}) {
  const { t } = useTranslation();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const rejectButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef(false);

  const { accept, reject } = useStorefrontTicketActions({
    token,
    canReview,
    onAccepted: ({ result, ticket: accepted }) => {
      onFailure(null);
      onAccepted({ result, ticket: accepted });
    },
    onAcceptFailed: (error: unknown) => {
      // O tradutor unico: codigo do servidor, frase de operador ou a copy da
      // tela. O texto cru do transporte nunca chega ao operador.
      onFailure(
        operatorErrorMessage(error, t, t("orders.ticketSheet.acceptFailed")),
      );
    },
    onRejected: () => {
      setRejecting(false);
      setReason("");
      onFailure(null);
    },
    onRejectFailed: (error: unknown) => {
      onFailure(
        operatorErrorMessage(error, t, t("orders.ticketSheet.rejectFailed")),
      );
    },
  });

  // Outro ticket na coluna: nada do anterior fica (motivo, formulario). A
  // falha e do ticket, nao da coluna: ela continua guardada na Central.
  useEffect(() => {
    setRejecting(false);
    setReason("");
  }, [ticket.id]);

  // Sem permissao, o formulario aberto fecha (a chamada ja nao sairia).
  useEffect(() => {
    if (canReview) return;
    setRejecting(false);
    setReason("");
  }, [canReview]);

  // "Cancelar" a recusa devolve o foco a quem abriu o formulario.
  useEffect(() => {
    if (rejecting || !returnFocusRef.current) return;
    returnFocusRef.current = false;
    rejectButtonRef.current?.focus({ preventScroll: true });
  }, [rejecting]);

  const busy = accept.isPending || reject.isPending;
  const repeats = repeatCount(ticket);
  const shakyAddress = addressIsShaky(ticket);
  // O carimbo do papel: a mesma regra da comanda do pedido aceito
  // (`link-payment.ts`). Forma online sem o dinheiro confirmado nao diz pago.
  const linkStamp = ticketLinkPaymentStamp(ticket);
  const linkStampText = linkStamp
    ? ticketLinkStampText(linkStamp, t, formatOrderMoney, ticket.totalCents)
    : null;
  const paymentLabel = ticket.paymentIntent
    ? t(PAYMENT_LABEL[ticket.paymentIntent])
    : null;
  const cashLine = cashLineOf(ticket, t);
  const deliveryMeta = deliveryMetaOf(ticket);
  const noticeHref = noticeHrefOf(ticket, { storeSlug, t });
  const channelLabel = ticket.channel ? t(CHANNEL_LABEL[ticket.channel]) : null;
  const itemsCount = ticket.itemsSnapshot.reduce(
    (sum, line) => sum + line.quantity,
    0,
  );
  const fee = ticket.deliveryFeeCents ?? 0;
  // Minutos inteiros, truncados: o MESMO numero da linha da fila ("ha 6 min")
  // e o mesmo formato do numero grande do pedido ("6 min", nao "6min").
  const waitedMinutes = Math.max(
    0,
    Math.floor((now - Date.parse(ticket.createdAt)) / 60_000),
  );
  const scheduledAt = ticket.scheduledFor ?? null;
  const scheduledToday =
    scheduledAt !== null &&
    new Date(scheduledAt).toDateString() === new Date(now).toDateString();
  // A hora marcada vence a espera nas DUAS filas: o agendado que ja entrou
  // na fila de agora (aceitavel) continua dizendo para quando e.
  const lead = scheduledAt !== null || scheduled
    ? {
        eyebrow: t("orders.ticketSheet.scheduledFor"),
        value: scheduledAt
          ? scheduledToday
            ? formatOrderTime(scheduledAt)
            : formatScheduleWhen(t, scheduledAt)
          : "—",
      }
    : {
        eyebrow: t("orders.ticketSheet.waiting"),
        value:
          waitedMinutes < 60
            ? t("orders.detail.lead.minutes", { count: waitedMinutes })
            : formatElapsed(waitedMinutes),
      };
  const pickup = ticket.channel !== "DELIVERY";
  const pathSteps: Array<{ key: string; label: string }> = [
    { key: "received", label: t("orders.detail.path.received") },
    { key: "accepted", label: t("orders.detail.path.accepted") },
    { key: "ready", label: t("orders.detail.path.ready") },
    ...(pickup
      ? [{ key: "pickedUp", label: t("orders.detail.path.pickedUp") }]
      : [
          { key: "dispatched", label: t("orders.detail.path.dispatched") },
          { key: "delivered", label: t("orders.detail.path.delivered") },
        ]),
  ];

  const submitRejection = () => {
    if (!canReview || busy) return;
    const trimmed = reason.trim();
    if (trimmed.length < 3) return;
    reject.mutate({ ticketId: ticket.id, reason: trimmed });
  };

  return (
    <aside className="order-detail-panel" data-ticket="true">
      <div className="order-detail-top" />
      <div className="order-sheet">
        <article
          className="order-comanda"
          aria-label={t("orders.detail.comandaAria")}
        >
          <div
            className="order-paper"
            data-collect={linkStamp?.kind === "COLLECT" ? "true" : undefined}
          >
            <header className="order-detail-header">
              <div className="order-detail-headline">
                {ticket.brandName ? (
                  <span className="order-detail-brand">{ticket.brandName}</span>
                ) : null}
                <span className="order-detail-who-name">
                  {ticket.customerName}
                </span>
              </div>
              <div className="order-detail-origin">
                <span className="order-detail-type">
                  <OrderOriginBadge origin="PUBLIC_LINK" />
                  {channelLabel}
                </span>
                <span className="order-detail-times">
                  {t("orders.detail.createdAt", {
                    time: formatOrderTime(ticket.createdAt),
                  })}
                </span>
              </div>
            </header>

            <section className="order-detail-section order-items-card">
              <header>
                <strong>{t("orders.detail.orderItems")}</strong>
                <span>{t("orders.common.items", { count: itemsCount })}</span>
              </header>
              <div className="order-detail-items">
                {ticket.itemsSnapshot.map((line, index) => (
                  <article
                    key={`${line.productId}-${index}`}
                    className="order-detail-item"
                  >
                    <div className="order-detail-item-main">
                      <strong>{line.quantity}x</strong>
                      <div>
                        <b>{line.name}</b>
                      </div>
                      <strong>
                        {formatOrderMoney(line.unitPriceCents * line.quantity)}
                      </strong>
                    </div>
                    {line.note ? (
                      <p className="order-item-note">
                        {t("orders.itemsList.notes", { notes: line.note })}
                      </p>
                    ) : null}
                  </article>
                ))}
              </div>
            </section>

            <section className="order-detail-section order-comanda-pay">
              <div className="order-comanda-stamp-area">
                {linkStampText ? (
                  <span className="order-stamp" data-tone={linkStampText.tone}>
                    {linkStampText.stamp}
                  </span>
                ) : null}
                {/* Pendente: a ressalva no lugar de "Pix — ja pago no link". */}
                {linkStampText?.note ? (
                  <span className="order-comanda-pay-note">{linkStampText.note}</span>
                ) : paymentLabel || cashLine ? (
                  <span className="order-comanda-pay-note">
                    {[paymentLabel, cashLine].filter(Boolean).join(". ")}
                  </span>
                ) : null}
                {ticket.paymentIntentNote ? (
                  <span className="order-comanda-pay-note">
                    {ticket.paymentIntentNote}
                  </span>
                ) : null}
              </div>
              <dl className="order-comanda-sum">
                {fee > 0 ? (
                  <>
                    <div>
                      <dt>{t("orders.detail.items")}</dt>
                      <dd>{formatOrderMoney(ticket.subtotalCents)}</dd>
                    </div>
                    <div>
                      <dt>{t("orders.channelPayment.deliveryFee")}</dt>
                      <dd>{formatOrderMoney(fee)}</dd>
                    </div>
                  </>
                ) : null}
                <div className="is-total">
                  <dt>{t("orders.detail.orderTotal")}</dt>
                  <dd>
                    <strong className="order-detail-total">
                      {formatOrderMoney(ticket.totalCents)}
                    </strong>
                  </dd>
                </div>
              </dl>
            </section>

            <section className="order-detail-section order-fulfillment-card">
              <header>
                <strong>{t("orders.detail.fulfillment")}</strong>
              </header>
              <div>
                <span>{t("orders.detail.phone")}</span>
                <strong>{ticket.customerPhone}</strong>
              </div>
              {ticket.addressLabel ? (
                <div>
                  <span>{t("orders.detail.destination")}</span>
                  <strong>
                    {ticket.addressLabel}
                    {ticket.addressReference
                      ? ` · ${t("orders.channelCard.reference", {
                          reference: ticket.addressReference,
                        })}`
                      : ""}
                    {deliveryMeta ? ` · ${deliveryMeta}` : ""}
                  </strong>
                </div>
              ) : null}
              {ticket.customerNote ? (
                <div>
                  <span>{t("orders.detail.instruction")}</span>
                  <strong className="order-fulfillment-note">
                    {ticket.customerNote}
                  </strong>
                </div>
              ) : null}
            </section>
          </div>
        </article>

        <section
          className="order-action"
          tabIndex={-1}
          aria-label={t("orders.detail.actionAria")}
          data-focus={rejecting ? "form" : undefined}
        >
          <button
            type="button"
            className="order-detail-close"
            onClick={onClose}
            aria-label={t("orders.detail.closeAria")}
          >
            <X size={18} />
          </button>

          {repeats > 1 || shakyAddress || failure ? (
            <div className="order-action-lines">
              {/* Reincidencia MARCA, nunca barra: contexto para quem decide. */}
              {repeats > 1 ? (
                <p className="order-detail-landed" data-tone="warn" role="status">
                  {t("publicOrderCard.repeatCustomer", { count: repeats })}
                </p>
              ) : null}
              {/* O endereco duvidoso NAO bloqueia: pede um telefonema. */}
              {shakyAddress ? (
                <p className="order-detail-landed" data-tone="warn" role="status">
                  {t("publicOrderCard.impreciseAddress", {
                    meters: ticket.precisionMeters,
                  })}
                </p>
              ) : null}
              {failure ? (
                <p className="order-detail-action-error" role="alert">
                  <span>{failure}</span>
                  <button
                    type="button"
                    className="order-detail-action-error-dismiss"
                    onClick={() => onFailure(null)}
                  >
                    {t("common.dismiss")}
                  </button>
                </p>
              ) : null}
            </div>
          ) : null}

          {rejecting && canReview ? (
            <section className="order-review-panel order-detail-confirm">
              <div className="order-review-headline">
                <strong>
                  {t("orders.ticketSheet.rejectTitle", {
                    name: ticket.customerName,
                  })}
                </strong>
                <span>{t("orders.ticketSheet.rejectNote")}</span>
              </div>
              <div className="order-review-reject">
                <label htmlFor="ticket-reject-reason">
                  {t("orders.storefrontInbox.rejectReason")}
                </label>
                <input
                  id="ticket-reject-reason"
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                  placeholder={t("orders.review.reasonPlaceholder")}
                  maxLength={200}
                  autoFocus
                />
                <div className="order-review-actions">
                  <button
                    type="button"
                    className="ros-button is-danger ds-btn ds-btn-danger ds-btn-md"
                    data-lead-action="true"
                    disabled={reason.trim().length < 3 || busy}
                    onClick={submitRejection}
                  >
                    {reject.isPending
                      ? t("orders.review.rejecting")
                      : t("orders.storefrontInbox.confirmReject")}
                  </button>
                  <button
                    type="button"
                    className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                    disabled={reject.isPending}
                    onClick={() => {
                      returnFocusRef.current = true;
                      setRejecting(false);
                      setReason("");
                    }}
                  >
                    {t("ui.confirm.cancel")}
                  </button>
                </div>
              </div>
            </section>
          ) : null}

          <div className="order-detail-body">
            <div className="order-action-lead">
              <span className="order-action-eyebrow">{lead.eyebrow}</span>
              <strong className="order-action-big">{lead.value}</strong>
            </div>

            {rejecting ? null : (
              <section className="order-review-panel">
                <div className="order-review-headline">
                  <span>
                    {scheduled
                      ? t("orders.storefrontInbox.scheduledLead")
                      : t("orders.review.subtitleLink")}
                  </span>
                </div>
                {/* O agendado nao ganha botao que so sabe falhar: o servidor
                    recusa o aceite antes da janela de preparo. Ganha a frase. */}
                {scheduled ? (
                  <p className="channel-schedule-warning" role="status">
                    {t("orders.storefrontInbox.scheduledLocked")}
                  </p>
                ) : null}
                {canReview ? (
                  <div className="order-review-actions">
                    {scheduled ? null : (
                      <button
                        type="button"
                        className="ros-button is-primary ds-btn ds-btn-primary ds-btn-md"
                        data-lead-action="true"
                        disabled={busy}
                        onClick={() => {
                          if (busy) return;
                          onFailure(null);
                          accept.mutate(ticket);
                        }}
                      >
                        {accept.isPending
                          ? t("orders.review.accepting")
                          : t("publicOrderCard.accept")}
                      </button>
                    )}
                    {/* Link e nao botao: o destino e outro aplicativo. Sem
                        telefone utilizavel o link nao aparece. */}
                    {noticeHref ? (
                      <a
                        className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                        href={noticeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={t("orders.storefrontInbox.noticeTitle")}
                      >
                        {t("orders.storefrontInbox.notice")}
                      </a>
                    ) : null}
                    {/* A recusa continua ligada no agendado: antes da janela
                        ainda da tempo de avisar o cliente. */}
                    <button
                      type="button"
                      ref={rejectButtonRef}
                      className="ros-button is-ghost ds-btn ds-btn-secondary ds-btn-md"
                      disabled={busy}
                      onClick={() => {
                        onFailure(null);
                        setRejecting(true);
                      }}
                    >
                      {t("orders.review.reject")}
                    </button>
                  </div>
                ) : null}
              </section>
            )}

            <ol className="order-path" aria-label={t("orders.detail.path.aria")}>
              {pathSteps.map((step, index) => (
                <li
                  key={step.key}
                  className="order-path-step"
                  data-state={index === 0 ? "now" : "todo"}
                >
                  <span className="order-path-dot" aria-hidden="true" />
                  <span>{step.label}</span>
                  {index === 0 ? (
                    <time>{formatOrderTime(ticket.createdAt)}</time>
                  ) : null}
                </li>
              ))}
            </ol>
          </div>
        </section>
      </div>
    </aside>
  );
}
