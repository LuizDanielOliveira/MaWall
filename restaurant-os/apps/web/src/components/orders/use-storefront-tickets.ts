import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, type PublicOrderTicket } from "../../lib/api";
import {
  deriveRemoteDataState,
  type RemoteDataState,
} from "../../lib/remote-data-state";

/**
 * OS PEDIDOS DO LINK QUE AINDA ESPERAM ACEITE, lidos para a FILA (Onda 2).
 *
 * O ticket do link (`PublicOrderTicket`) so vira `Order` no aceite; ate la ele
 * vive na caixa "Pedidos do link", acima da fila, e nao entra em grupo, numero
 * de aba nem ponto de atencao. Este gancho e o primeiro passo para mudar isso:
 * ele SO LE. Nada desenha os tickets na fila ainda -- isso so entra junto com a
 * coluna de acao que sabe aceitar e recusar um ticket.
 *
 * AS MESMAS CHAVES da caixa (`["storefront-inbox"]` e `["storefront-inbox",
 * "scheduled"]`): o react-query serve as duas leituras da mesma entrada, entao
 * nao sai requisicao a mais, e toda invalidacao que ja existe (aceite, recusa,
 * realtime `public_order.*`) atualiza a fila junto com a caixa.
 *
 * A MESMA AUTORIDADE da caixa: sem `canReview` nao ha consulta, e o dado em
 * cache de quem podia ver nao vaza para quem nao pode (o mesmo marcador da
 * caixa, `canReview ? (data ?? []) : []`).
 *
 * O VAZIO SO E AFIRMADO COM RESPOSTA BOA E FRESCA (P0-08 da caixa): o estado
 * de cada fila sai do kernel da casa (`remote-data-state`). Falha de rede com
 * lista vazia e "nao sei", nunca "nenhum pedido aguardando".
 */
export type StorefrontTicketsRead = {
  /** Pedidos para agora, o mais antigo primeiro (como o servidor manda). */
  now: PublicOrderTicket[];
  /** Pedidos agendados, que ainda nao entraram na fila de agora. */
  scheduled: PublicOrderTicket[];
  nowState: RemoteDataState;
  scheduledState: RemoteDataState;
};

/** A janela da caixa: cobre o `refetchInterval` de 30 s com folga. */
const NOW_STALE_AFTER_MS = 45_000;
/** O agendado nao muda de minuto a minuto: a janela acompanha os 120 s. */
const SCHEDULED_STALE_AFTER_MS = 150_000;

export function useStorefrontTickets({
  token,
  canReview,
  online,
}: {
  token: string | null | undefined;
  canReview: boolean;
  online: boolean;
}): StorefrontTicketsRead {
  const nowQuery = useQuery({
    queryKey: ["storefront-inbox"],
    queryFn: () => api.storefront.inbox(token as string),
    enabled: Boolean(token) && canReview,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
  const scheduledQuery = useQuery({
    queryKey: ["storefront-inbox", "scheduled"],
    queryFn: () =>
      api.storefront.inbox(token as string, undefined, "scheduled"),
    enabled: Boolean(token) && canReview,
    refetchInterval: 120_000,
    refetchIntervalInBackground: false,
  });

  const { data } = nowQuery;
  const now = useMemo(
    () => (canReview ? (data ?? []) : []),
    [canReview, data],
  );
  const scheduledData = scheduledQuery.data;
  const scheduled = useMemo(
    () => (canReview ? (scheduledData ?? []) : []),
    [canReview, scheduledData],
  );

  const nowState = canReview
    ? deriveRemoteDataState({
        signals: [nowQuery],
        hasData: data !== undefined,
        isEmpty: now.length === 0,
        online,
        staleAfterMs: NOW_STALE_AFTER_MS,
      })
    : "forbidden";
  const scheduledState = canReview
    ? deriveRemoteDataState({
        signals: [scheduledQuery],
        hasData: scheduledData !== undefined,
        isEmpty: scheduled.length === 0,
        online,
        staleAfterMs: SCHEDULED_STALE_AFTER_MS,
      })
    : "forbidden";

  return { now, scheduled, nowState, scheduledState };
}
