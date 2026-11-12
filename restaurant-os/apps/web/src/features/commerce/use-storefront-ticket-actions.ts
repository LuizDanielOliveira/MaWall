import { useRef } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, type PublicOrderTicket } from "../../lib/api";

/**
 * ACEITAR E RECUSAR UM PEDIDO DO LINK — uma copia so da chamada.
 *
 * A caixa "Pedidos do link" e a coluna da acao da fila de Pedidos (Onda 2)
 * decidem o MESMO ticket. Duas copias da mutacao seriam duas regras sobre o
 * que acontece depois do aceite (quais chaves invalidar, quando recusar a
 * chamada sem autoridade), livres para divergir em silencio. A tela que chama
 * so diz o que MOSTRAR (o aviso de corrida, a falha); a chamada, a autoridade
 * e as invalidacoes moram aqui.
 *
 * A AUTORIDADE E RECONFERIDA NO INSTANTE DA CHAMADA: um clique preso num
 * render antigo nao alcanca a API depois de a permissao cair (a ref acompanha
 * `canReview` a cada render). Sem permissao a chamada nem sai: FORBIDDEN.
 */
export type StorefrontAcceptResult = Awaited<
  ReturnType<typeof api.storefront.accept>
>;

export function useStorefrontTicketActions({
  token,
  canReview,
  onAccepted,
  onAcceptFailed,
  onRejected,
  onRejectFailed,
}: {
  token: string | null;
  canReview: boolean;
  onAccepted?: (input: {
    result: StorefrontAcceptResult;
    ticket: PublicOrderTicket;
  }) => void;
  onAcceptFailed?: (error: unknown) => void;
  onRejected?: () => void;
  onRejectFailed?: (error: unknown) => void;
}) {
  const queryClient = useQueryClient();
  const reviewAuthorityRef = useRef(canReview);
  reviewAuthorityRef.current = canReview;

  /**
   * A resposta do aceite e devolvida a quem chamou: `deliveryCreated` e
   * `stationNotice` sao avisos que a TELA mostra, e cada tela os mostra no
   * proprio lugar da decisao.
   */
  const accept = useMutation({
    mutationFn: async (ticket: PublicOrderTicket) => {
      if (!token || !reviewAuthorityRef.current) throw new Error("FORBIDDEN");
      const result = await api.storefront.accept(token, ticket.id);
      return { result, ticket };
    },
    onSuccess: ({ result, ticket }) => {
      onAccepted?.({ result, ticket });
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
      // O pedido virou Order de verdade: a cozinha e a lista de pedidos
      // precisam refletir isso sem F5.
      void queryClient.invalidateQueries({ queryKey: ["orders"] });
      void queryClient.invalidateQueries({ queryKey: ["kitchen"] });
    },
    onError: (error: unknown) => {
      onAcceptFailed?.(error);
    },
  });

  const reject = useMutation({
    mutationFn: (input: { ticketId: string; reason: string }) => {
      if (!token || !reviewAuthorityRef.current) throw new Error("FORBIDDEN");
      return api.storefront.reject(token, input.ticketId, input.reason);
    },
    onSuccess: () => {
      onRejected?.();
      void queryClient.invalidateQueries({ queryKey: ["storefront-inbox"] });
    },
    onError: (error: unknown) => {
      onRejectFailed?.(error);
    },
  });

  return { accept, reject };
}
