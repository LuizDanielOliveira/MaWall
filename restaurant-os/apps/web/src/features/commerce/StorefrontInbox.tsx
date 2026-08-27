import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api, type PublicOrderTicket } from "../../lib/api";
import {
  joinNoticeLines,
  storefrontTrackingUrl,
  whatsAppNoticeHref,
} from "../../components/delivery/customer-notice.js";
import { deriveRemoteDataState } from "../../lib/remote-data-state";
import { useOnlineStatus } from "../../components/remote-data/RemoteDataBoundary";
import { formatAge, formatCurrency, formatDateTime } from "../../ui/formatters";
import "./storefront-inbox.css";

type Props = {
  /** `null` enquanto a sessao nao resolveu; a consulta fica desligada. */
  token: string | null;
  canReview: boolean;
  /**
   * B4 camada 1 — o endereco publico da loja, quando quem monta a tela o tem.
   *
   * Fica como prop e nao como consulta propria porque `GET /v1/storefront/config`
   * exige `branch.manage`, e quem opera a caixa de entrada costuma ter so a
   * permissao de revisar: uma consulta aqui responderia 403 para o caixa e
   * encheria a tela de erro por causa de um enfeite da mensagem.
   */
  storeSlug?: string | null;
};

/**
 * Origem do app publico — a MESMA regra do painel de configuracao do link.
 * Em desenvolvimento o cardapio roda numa porta propria; em producao vem da
 * variavel de build, porque o admin e a loja publica nao compartilham origem.
 */
const STOREFRONT_ORIGIN =
  (import.meta.env.VITE_STOREFRONT_ORIGIN as string | undefined) ??
  (import.meta.env.DEV ? "http://localhost:5176" : window.location.origin);

/**
 * O token de acompanhamento DESTE ticket, quando existir na resposta.
 *
 * Hoje ele nunca existe: `PublicOrderTicket` grava apenas o SHA-256 do token
 * (`schema.prisma`, `trackingTokenHash`) e o token cru so aparece uma vez, na
 * resposta ao cliente. A leitura defensiva e a costura: no dia em que a API
 * expuser um token de compartilhamento para o operador, o link entra na
 * mensagem sem tocar nesta tela. Ate la a mensagem sai sem link — que e melhor
 * que sair com um link que abre "pedido nao encontrado".
 */
function trackingTokenOf(ticket: PublicOrderTicket): string | null {
  return (ticket as { trackingToken?: string | null }).trackingToken ?? null;
}

const money = formatCurrency;

/** "ha 3 min" — quanto tempo o cliente esta esperando sem saber de nada. */
function waitingFor(iso: string) {
  return formatAge(iso);
}

/**
 * Caixa de entrada do link publico.
 *
 * O pedido que chega aqui AINDA NAO existe como pedido: nao ha comanda, conta
 * nem baixa de estoque. Um humano decide. Enquanto ninguem decide, tem um
 * cliente esperando sem saber — por isso a espera aparece em cada cartao e a
 * fila e ordenada pelo mais antigo.
 */
export function StorefrontInbox({ token, canReview, storeSlug }: Props) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const reviewAuthorityRef = useRef(canReview);
  reviewAuthorityRef.current = canReview;

  const inbox = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token) && canReview,
    // A espera do cliente e contada em minutos na tela; sem atualizar, o
    // numero congela e o operador subestima o atraso.
    refetchInterval: 30_000,
    // Contrato de cadencia UI-01: em aba oculta o poll pausa e o focus
    // refetch cobre o retorno. Quem precisa ouvir em segundo plano e a
    // CAMPAINHA (StorefrontAlert), que tem observer proprio da mesma chave.
    refetchIntervalInBackground: false,
  });
  const { data } = inbox;
  const online = useOnlineStatus();

  const accept = useMutation({
    mutationFn: (ticketId: string) => {
      if (!token || !reviewAuthorityRef.current) throw new Error("FORBIDDEN");
      return api.storefront.accept(token, ticketId);
    },
    onSuccess: () => {
      setFailure(null);
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
      // O pedido virou Order de verdade: a cozinha e a lista de pedidos
      // precisam refletir isso sem F5.
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
    },
    onError: (error: unknown) => {
      setFailure(
        error instanceof Error
          ? error.message
          : "Nao foi possivel aceitar o pedido.",
      );
    },
  });

  const reject = useMutation({
    mutationFn: (input: { ticketId: string; reason: string }) => {
      if (!token || !reviewAuthorityRef.current) throw new Error("FORBIDDEN");
      return api.storefront.reject(token, input.ticketId, input.reason);
    },
    onSuccess: () => {
      setRejecting(null);
      setReason("");
      setFailure(null);
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
    },
  });

  const tickets = useMemo(
    () => (canReview ? (data ?? []) : []),
    [canReview, data],
  );

  /**
   * P0-08 — autoridade da fila pelo kernel da casa (`remote-data-state`).
   *
   * Esta fila e de pedidos JA PAGOS pelo link publico. Antes, qualquer falha
   * de rede virava `data ?? []` e a tela imprimia "Nenhum pedido aguardando"
   * — um vazio inventado, com autoridade, em cima de erro. Foi exatamente
   * isso que cegou o dono durante um incidente real.
   *
   * A janela de 45s cobre o proprio `refetchInterval` de 30s: um poll de
   * fundo saudavel nao rebaixa a fila para "stale" a cada volta, mas dado
   * mais velho que a janela (aba suspensa, rede caida) deixa de sustentar a
   * afirmacao de fila vazia.
   */
  const remoteState = deriveRemoteDataState({
    signals: [inbox],
    hasData: data !== undefined,
    isEmpty: tickets.length === 0,
    online,
    staleAfterMs: 45_000,
  });
  // Hora da ultima lista BOA: e o que separa "nao sei desde 14:32" de um
  // "nao sei" sem chao nenhum.
  const lastSyncAt = inbox.dataUpdatedAt;
  const failedHard = remoteState === "failed" || remoteState === "unavailable";
  // Cache vivo + falha de disponibilidade (ou aba offline): a lista anterior
  // continua util, mas a tela diz que ela e passado — nunca a finge fresca.
  const degraded =
    !failedHard &&
    data !== undefined &&
    (inbox.isError || remoteState === "offline-stale");

  useEffect(() => {
    if (canReview) return;
    setRejecting(null);
    setReason("");
    setFailure(null);
  }, [canReview]);

  const submitRejection = useCallback(
    (ticketId: string) => {
      if (!reviewAuthorityRef.current) return;
      if (reason.trim().length < 3) return;
      reject.mutate({ ticketId, reason: reason.trim() });
    },
    [reason, reject],
  );

  /**
   * B4 camada 1 — "avisar cliente" em um clique, sem credencial nenhuma.
   *
   * Quem pede pelo link fecha a aba e fica no escuro: nao ha um unico envio de
   * WhatsApp/SMS/e-mail no servidor. Aqui o sistema so MONTA a mensagem e abre
   * o `wa.me`; quem envia e o operador, do aparelho dele, com o gesto dele.
   * Sem telefone utilizavel o botao nao aparece — nao ha versao "quase certa"
   * de mandar mensagem para um numero.
   */
  const noticeHrefFor = useCallback(
    (ticket: PublicOrderTicket) => {
      const trackingUrl = storefrontTrackingUrl({
        origin: STOREFRONT_ORIGIN,
        slug: storeSlug,
        token: trackingTokenOf(ticket),
      });
      return whatsAppNoticeHref({
        phone: ticket.customerPhone,
        message: joinNoticeLines([
          t("orders.storefrontInbox.noticeHello", {
            name: ticket.customerName,
          }),
          t("orders.storefrontInbox.noticeReceived", {
            total: money(ticket.totalCents),
          }),
          trackingUrl
            ? t("orders.storefrontInbox.noticeTrack", { url: trackingUrl })
            : t("orders.storefrontInbox.noticeSoon"),
        ]),
      });
    },
    [storeSlug, t],
  );

  if (!canReview) return null;

  // Falha sem lista aproveitavel (rede/servidor sem cache, ou um veredito
  // autoritativo como 401/403, que revoga o cache): a falha aparece COMO
  // falha, com o caminho de volta. Nunca como fila vazia.
  if (failedHard) {
    return (
      <section className="sfi">
        <header className="sfi__head">
          <h3 className="sfi__title">Pedidos do link</h3>
        </header>
        <div className="sfi__load-failed" role="alert">
          <p className="sfi__load-failed-title">
            {t("orders.storefrontInbox.loadFailed")}
          </p>
          <p className="sfi__load-failed-body">
            {t("orders.storefrontInbox.loadFailedBody")}
          </p>
          {lastSyncAt > 0 ? (
            <p className="sfi__load-failed-sync">
              {t("orders.storefrontInbox.lastSync", {
                timestamp: formatDateTime(lastSyncAt),
              })}
            </p>
          ) : null}
          <button
            type="button"
            className="sfi__btn sfi__btn--retry"
            disabled={inbox.isFetching}
            onClick={() => void inbox.refetch()}
          >
            {t("orders.storefrontInbox.retry")}
          </button>
        </div>
      </section>
    );
  }

  // "Nenhum pedido aguardando" e uma afirmacao com autoridade: so sai depois
  // de um sucesso FRESCO do servidor (ready-empty), nunca por cache ausente,
  // falha engolida ou dado vencido.
  if (remoteState === "ready-empty") {
    return (
      <section className="sfi">
        <header className="sfi__head">
          <h3 className="sfi__title">Pedidos do link</h3>
        </header>
        <p className="sfi__empty">
          Nenhum pedido aguardando. Os que chegarem pelo link aparecem aqui
          antes de irem para a cozinha.
        </p>
      </section>
    );
  }

  return (
    <section className="sfi">
      <header className="sfi__head">
        <h3 className="sfi__title">Pedidos do link</h3>
        {tickets.length > 0 ? (
          <span className="sfi__badge">{tickets.length}</span>
        ) : null}
      </header>

      {degraded ? (
        <div className="sfi__degraded" role="alert">
          <p className="sfi__degraded-text">
            {t("orders.storefrontInbox.staleWarn")}
            {lastSyncAt > 0
              ? ` ${t("orders.storefrontInbox.lastSync", {
                  timestamp: formatDateTime(lastSyncAt),
                })}`
              : null}
          </p>
          <button
            type="button"
            className="sfi__btn sfi__btn--retry"
            disabled={inbox.isFetching}
            onClick={() => void inbox.refetch()}
          >
            {t("orders.storefrontInbox.retry")}
          </button>
        </div>
      ) : null}

      {failure ? (
        <p className="sfi__failure" role="alert">
          {failure}
        </p>
      ) : null}

      <ul className="sfi__list">
        {tickets.map((ticket: PublicOrderTicket) => {
          const noticeHref = noticeHrefFor(ticket);
          return (
            <li key={ticket.id} className="sfi__card">
              <div className="sfi__row">
                <div>
                  <p className="sfi__customer">{ticket.customerName}</p>
                  <p className="sfi__meta">
                    {ticket.customerPhone} · esperando{" "}
                    {waitingFor(ticket.createdAt)}
                  </p>
                </div>
                <strong className="sfi__total">
                  {money(ticket.totalCents)}
                </strong>
              </div>

              <ul className="sfi__items">
                {ticket.itemsSnapshot.map((line, index) => (
                  <li key={`${line.productId}-${index}`}>
                    <span className="sfi__qty">{line.quantity}×</span>{" "}
                    {line.name}
                    {line.note ? (
                      <span className="sfi__note"> — {line.note}</span>
                    ) : null}
                  </li>
                ))}
              </ul>

              {ticket.customerNote ? (
                <p className="sfi__customer-note">{ticket.customerNote}</p>
              ) : null}

              {rejecting === ticket.id ? (
                <div className="sfi__reject">
                  <label className="sfi__field">
                    <span>Motivo da recusa</span>
                    <input
                      type="text"
                      value={reason}
                      onChange={(event) => setReason(event.target.value)}
                      placeholder="Ex.: item em falta hoje"
                      autoFocus
                    />
                  </label>
                  <div className="sfi__actions">
                    <button
                      type="button"
                      className="sfi__btn sfi__btn--ghost"
                      onClick={() => {
                        setRejecting(null);
                        setReason("");
                      }}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="sfi__btn sfi__btn--danger"
                      disabled={reason.trim().length < 3 || reject.isPending}
                      onClick={() => submitRejection(ticket.id)}
                    >
                      Confirmar recusa
                    </button>
                  </div>
                </div>
              ) : (
                <div className="sfi__actions">
                  <button
                    type="button"
                    className="sfi__btn sfi__btn--ghost"
                    onClick={() => setRejecting(ticket.id)}
                  >
                    Recusar
                  </button>
                  {/* Link e nao botao: o destino e outro aplicativo, e o operador
                    precisa poder abrir sem perder a fila de vista. Sem telefone
                    utilizavel o link nao aparece — nao ha meio-termo entre
                    mandar para o cliente certo e mandar para um estranho. */}
                  {noticeHref ? (
                    <a
                      className="sfi__btn sfi__btn--notice"
                      href={noticeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t("orders.storefrontInbox.noticeTitle")}
                    >
                      {t("orders.storefrontInbox.notice")}
                    </a>
                  ) : null}
                  <button
                    type="button"
                    className="sfi__btn sfi__btn--primary"
                    disabled={accept.isPending}
                    onClick={() => accept.mutate(ticket.id)}
                  >
                    Aceitar e enviar à cozinha
                  </button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
