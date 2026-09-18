import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Copy, MessageCircle, UserPlus } from "lucide-react";
import { api } from "../../lib/api";
import { operatorErrorMessage } from "../../lib/operator-error";
import { emberPointerDown } from "../../ui/press-ember";
import { formatAge, formatDateTime } from "../../ui/formatters";
import { createCourierLinkAttempts } from "./courier-link-attempt.js";
import { normalizeWhatsAppPhone } from "./customer-notice.js";
import {
  courierLinkWhatsAppHref,
  type useCourierLinkSender,
} from "./courier-link";
import { courierPayReady } from "./courier-pay-view.js";
import type { DeliveryCourier } from "../../lib/api";

type Sender = ReturnType<typeof useCourierLinkSender>;

/**
 * "MANDAR PELO WHATSAPP" — o mesmo botao no dock e na ficha do entregador.
 *
 * Tres estados, e nenhum deles mente:
 *
 *  - SEM TELEFONE nao existe `wa.me` possivel. O botao diz isso e leva ao
 *    cadastro daquela pessoa (`normalizeWhatsAppPhone` recusa 8/9 digitos sem
 *    DDD de proposito: adivinhar o DDD mandaria o portal do entregador para um
 *    estranho em outra cidade). Sem permissao de cadastro ele fica desativado
 *    com o motivo no titulo, em vez de sumir sem explicacao.
 *  - COM TELEFONE ele emite o link e abre o WhatsApp do operador. Emitir de
 *    novo NAO troca o token: o link que ja esta no celular continua valendo.
 *  - JANELA BLOQUEADA pelo navegador vira uma ancora visivel. O link ja foi
 *    emitido; fingir que o WhatsApp abriu seria pior do que pedir o toque.
 */
export function CourierLinkSendButton({
  courier,
  sender,
  onRegister,
  canRegister,
  compact = false,
}: {
  courier: { id: string; name: string; phone: string | null };
  sender: Sender;
  onRegister: () => void;
  canRegister: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const reachable = normalizeWhatsAppPhone(courier.phone) !== null;
  const issue = sender.issued[courier.id];
  const sending = sender.pendingId === courier.id;
  const blockedHref =
    sender.blockedId === courier.id
      ? courierLinkWhatsAppHref(issue, courier.phone)
      : null;

  if (!reachable) {
    return (
      <button
        type="button"
        className="rd-btn rd-btn-notice"
        disabled={!canRegister}
        title={t("delivery.courierLink.noPhoneTitle", { name: courier.name })}
        onPointerDown={emberPointerDown}
        onClick={onRegister}
      >
        <UserPlus size={13} aria-hidden="true" />{" "}
        {t("delivery.courierLink.noPhone")}
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        className="rd-btn rd-btn-notice"
        disabled={sender.pending}
        title={t("delivery.courierLink.sendTitle")}
        onPointerDown={emberPointerDown}
        onClick={() =>
          sender.send({
            id: courier.id,
            name: courier.name,
            phone: courier.phone,
          })
        }
      >
        <MessageCircle size={13} aria-hidden="true" />{" "}
        {sending
          ? t("delivery.courierLink.sending")
          : issue && !compact
            ? t("delivery.courierLink.sendAgain")
            : t("delivery.courierLink.send")}
      </button>
      {blockedHref && (
        <a
          className="rd-btn rd-btn-notice"
          href={blockedHref}
          target="_blank"
          rel="noopener noreferrer"
          title={t("delivery.courierLink.blocked")}
          onPointerDown={emberPointerDown}
        >
          <MessageCircle size={13} aria-hidden="true" />{" "}
          {t("delivery.courierLink.openWhatsApp")}
        </a>
      )}
    </>
  );
}

/**
 * O ESTADO DO LINK na ficha do entregador — e as duas acoes que ele permite.
 *
 * O que a ficha diz vem de `GET /delivery/couriers/:id/link`, que NUNCA carrega
 * o token: ate quando o link esta vivo, quando a pessoa abriu o portal pela
 * ultima vez e quantas vezes ele ja foi mandado. Tres ausencias tem frase
 * propria — sem link, nunca aberto e nunca enviado — porque "0" e "nao sei"
 * nao sao a mesma resposta na mao de quem decide se manda de novo.
 *
 * "COPIAR LINK" so existe DEPOIS de mandar, nesta sessao: o token cru sai uma
 * unica vez, na resposta de mandar. Sem ele, o botao honesto e mandar de novo
 * — e mandar de novo nao troca o token, entao o link que ja esta no celular
 * continua valendo.
 *
 * "REVOGAR E GERAR OUTRO" PERGUNTA ANTES. Revogar invalida o link que o
 * motoboy tem no celular agora: ele para de conseguir relatar no meio da rota
 * ate receber outro. Um toque sem pergunta faria isso em silencio.
 *
 * E O CARTAO DIZ SE DA PARA PAGAR ESTA PESSOA, pelo mesmo precedente do "sem
 * telefone" logo acima: mandar o portal para quem ainda nao tem regua de
 * pagamento poe alguem na rua sem valor combinado. A permissao continua — a
 * ausencia do aviso e que nao.
 */
export function CourierLinkCard({
  token,
  courier,
  sender,
  canRevoke,
  onRegister,
  onRegisterPay,
}: {
  token: string;
  courier: { id: string; name: string; phone: string | null } & Partial<
    Pick<
      DeliveryCourier,
      | "payConfigured"
      | "payModel"
      | "payFixedCents"
      | "payPerKmCents"
      | "payPercentBps"
      | "payZoneCents"
    >
  >;
  sender: Sender;
  canRevoke: boolean;
  onRegister: () => void;
  /** Leva ao bloco de pagamento da MESMA ficha; ausente, o aviso so informa. */
  onRegisterPay?: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const issue = sender.issued[courier.id];
  /**
   * A TENTATIVA ABERTA DE REVOGAR, para a chave de idempotencia.
   *
   * Revogar duas vezes pelo mesmo toque (duplo clique, retentativa depois de
   * timeout) tem de ser UMA revogacao. Mas a chave nao pode ser fixa por
   * entregador: revogar, mandar outro link e revogar de novo precisa revogar o
   * SEGUNDO link — com chave fixa o servidor devolveria o recibo da primeira
   * revogacao e deixaria o link vivo no celular do motoboy enquanto a ficha
   * diz "revogado". Por isso a chave e da TENTATIVA, e so o sucesso a troca.
   */
  const attempts = useRef(createCourierLinkAttempts()).current;

  const statusQuery = useQuery({
    queryKey: ["delivery", "couriers", "link", courier.id],
    queryFn: ({ signal }) =>
      api.deliveryCourierLinkStatus(token, courier.id, { signal }),
  });
  const revokeMut = useMutation({
    mutationFn: () =>
      api.deliveryCourierLinkRevoke(
        token,
        courier.id,
        attempts.key("revoke", courier.id),
      ),
    onSuccess: async () => {
      attempts.settle("revoke", courier.id);
      setAsking(false);
      setNote(t("delivery.courierLink.revoked"));
      sender.forget(courier.id);
      await queryClient.invalidateQueries({
        queryKey: ["delivery", "couriers", "link", courier.id],
      });
    },
    onError: (error) =>
      setNote(
        operatorErrorMessage(error, t, t("delivery.courierLink.revokeError")),
      ),
  });

  const state = statusQuery.data;
  const copy = async () => {
    if (!issue) return;
    try {
      await navigator.clipboard.writeText(issue.href);
      setNote(t("delivery.courierLink.copied"));
    } catch {
      setNote(t("delivery.courierLink.copyError"));
    }
  };

  return (
    <div className="rd-link-card">
      <h3>{t("delivery.courierLink.title")}</h3>
      <p className="rd-link-note">
        {statusQuery.isLoading
          ? t("delivery.courierLink.statusLoading")
          : statusQuery.isError
            ? t("delivery.courierLink.statusError")
            : state?.active && state.expiresAt
              ? t("delivery.courierLink.active", {
                  date: formatDateTime(state.expiresAt),
                })
              : t("delivery.courierLink.inactive")}
      </p>
      {state && !statusQuery.isError && (
        <p className="rd-link-note">
          {state.lastSeenAt
            ? t("delivery.courierLink.lastSeen", {
                when: formatAge(state.lastSeenAt),
              })
            : t("delivery.courierLink.neverSeen")}
          {" · "}
          {state.sentCount > 0
            ? t("delivery.courierLink.sentCount", { count: state.sentCount })
            : t("delivery.courierLink.neverSent")}
        </p>
      )}
      {note && (
        <p className="rd-link-note" role="status">
          {note}
        </p>
      )}
      {courierPayReady(courier) === false && (
        <p className="rd-link-note rd-pay-chip">
          {t("delivery.couriers.pay.missing")}
          {onRegisterPay && (
            <button
              type="button"
              className="rd-btn rd-btn-notice"
              onPointerDown={emberPointerDown}
              onClick={onRegisterPay}
            >
              <UserPlus size={13} aria-hidden="true" />{" "}
              {t("delivery.couriers.pay.fixAction")}
            </button>
          )}
        </p>
      )}
      {asking ? (
        <div className="rd-link-actions">
          <p className="rd-link-note" role="alert">
            {t("delivery.courierLink.revokeAsk", { name: courier.name })}
          </p>
          <button
            type="button"
            className="rd-btn rd-link-revoke"
            disabled={revokeMut.isPending}
            onPointerDown={emberPointerDown}
            onClick={() => revokeMut.mutate()}
          >
            <Ban size={13} aria-hidden="true" />{" "}
            {t("delivery.courierLink.revokeConfirm")}
          </button>
          <button
            type="button"
            className="rd-btn"
            onPointerDown={emberPointerDown}
            onClick={() => setAsking(false)}
          >
            {t("delivery.courierLink.revokeCancel")}
          </button>
        </div>
      ) : (
        <div className="rd-link-actions">
          <CourierLinkSendButton
            courier={courier}
            sender={sender}
            onRegister={onRegister}
            canRegister
          />
          {issue && (
            <button
              type="button"
              className="rd-btn"
              onPointerDown={emberPointerDown}
              onClick={() => void copy()}
            >
              <Copy size={13} aria-hidden="true" />{" "}
              {t("delivery.courierLink.copy")}
            </button>
          )}
          {canRevoke && state?.active && (
            <button
              type="button"
              className="rd-btn"
              onPointerDown={emberPointerDown}
              onClick={() => {
                setNote(null);
                setAsking(true);
              }}
            >
              <Ban size={13} aria-hidden="true" />{" "}
              {t("delivery.courierLink.revoke")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
