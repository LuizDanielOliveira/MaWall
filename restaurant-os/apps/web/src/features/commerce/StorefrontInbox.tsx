import { useCallback, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, type PublicOrderTicket } from "../../lib/api";
import "./storefront-inbox.css";

type Props = {
  /** `null` enquanto a sessao nao resolveu; a consulta fica desligada. */
  token: string | null;
  canReview: boolean;
};

function money(cents: number) {
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
  }).format(cents / 100);
}

/** "ha 3 min" — quanto tempo o cliente esta esperando sem saber de nada. */
function waitingFor(iso: string) {
  const minutes = Math.max(
    0,
    Math.round((Date.now() - new Date(iso).getTime()) / 60_000),
  );
  if (minutes < 1) return "agora";
  if (minutes < 60) return `ha ${minutes} min`;
  return `ha ${Math.floor(minutes / 60)} h`;
}

/**
 * Caixa de entrada do link publico.
 *
 * O pedido que chega aqui AINDA NAO existe como pedido: nao ha comanda, conta
 * nem baixa de estoque. Um humano decide. Enquanto ninguem decide, tem um
 * cliente esperando sem saber — por isso a espera aparece em cada cartao e a
 * fila e ordenada pelo mais antigo.
 */
export function StorefrontInbox({ token, canReview }: Props) {
  const queryClient = useQueryClient();
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [failure, setFailure] = useState<string | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token) && canReview,
    // A espera do cliente e contada em minutos na tela; sem atualizar, o
    // numero congela e o operador subestima o atraso.
    refetchInterval: 30_000,
  });

  const accept = useMutation({
    mutationFn: (ticketId: string) =>
      api.storefront.accept(token as string, ticketId),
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
    mutationFn: (input: { ticketId: string; reason: string }) =>
      api.storefront.reject(token as string, input.ticketId, input.reason),
    onSuccess: () => {
      setRejecting(null);
      setReason("");
      setFailure(null);
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
    },
  });

  const tickets = useMemo(() => data ?? [], [data]);

  const submitRejection = useCallback(
    (ticketId: string) => {
      if (reason.trim().length < 3) return;
      reject.mutate({ ticketId, reason: reason.trim() });
    },
    [reason, reject],
  );

  if (!canReview) return null;

  if (!isLoading && tickets.length === 0) {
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

      {failure ? (
        <p className="sfi__failure" role="alert">
          {failure}
        </p>
      ) : null}

      <ul className="sfi__list">
        {tickets.map((ticket: PublicOrderTicket) => (
          <li key={ticket.id} className="sfi__card">
            <div className="sfi__row">
              <div>
                <p className="sfi__customer">{ticket.customerName}</p>
                <p className="sfi__meta">
                  {ticket.customerPhone} · esperando{" "}
                  {waitingFor(ticket.createdAt)}
                </p>
              </div>
              <strong className="sfi__total">{money(ticket.totalCents)}</strong>
            </div>

            <ul className="sfi__items">
              {ticket.itemsSnapshot.map((line, index) => (
                <li key={`${line.productId}-${index}`}>
                  <span className="sfi__qty">{line.quantity}×</span> {line.name}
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
        ))}
      </ul>
    </section>
  );
}
