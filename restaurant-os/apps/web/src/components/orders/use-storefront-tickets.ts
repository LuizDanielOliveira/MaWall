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
 * O ticket do link (`PublicOrderTicket`) so vira `Order` no aceite. Ate a
 * Onda 2 ele vivia na caixa "Pedidos do link", acima da fila; agora ele e uma
 * linha da fila (grupo, numero de aba, ponto de atencao, origem e busca), e a
 * caixa saiu da tela. Este gancho e a LEITURA dele: so le, nunca decide.
 *
 * AS MESMAS CHAVES de sempre (`["storefront-inbox"]` e `["storefront-inbox",
 * "scheduled"]`): a campainha (`StorefrontAlert`) observa a mesma entrada, e
 * toda invalidacao que ja existe (aceite, recusa, realtime `public_order.*`)
 * atualiza a fila sem aprender uma chave nova.
 *
 * AUTORIDADE: sem `canReview` nao ha consulta, e o dado em cache de quem podia
 * ver nao vaza para quem nao pode (`canReview ? (data ?? []) : []`).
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
  /** A hora da ultima lista BOA de cada fila (0 = nenhuma ainda). */
  nowUpdatedAt: number;
  scheduledUpdatedAt: number;
  /** Alguma das duas filas esta sendo pedida agora. */
  fetching: boolean;
  /** Pede as duas filas de novo (o "Tentar de novo" da falha). */
  refetch: () => void;
};

/** A janela da caixa: cobre o `refetchInterval` de 30 s com folga. */
const NOW_STALE_AFTER_MS = 45_000;
/** O agendado nao muda de minuto a minuto: a janela acompanha os 120 s. */
const SCHEDULED_STALE_AFTER_MS = 150_000;

const NONE: PublicOrderTicket[] = [];

function revoked(state: RemoteDataState) {
  return state === "failed" || state === "forbidden";
}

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
  const nowRead = useMemo(
    () => (canReview ? (data ?? []) : []),
    [canReview, data],
  );
  const scheduledData = scheduledQuery.data;
  const scheduledRead = useMemo(
    () => (canReview ? (scheduledData ?? []) : []),
    [canReview, scheduledData],
  );

  const nowState = canReview
    ? deriveRemoteDataState({
        signals: [nowQuery],
        hasData: data !== undefined,
        isEmpty: nowRead.length === 0,
        online,
        staleAfterMs: NOW_STALE_AFTER_MS,
      })
    : "forbidden";
  const scheduledState = canReview
    ? deriveRemoteDataState({
        signals: [scheduledQuery],
        hasData: scheduledData !== undefined,
        isEmpty: scheduledRead.length === 0,
        online,
        staleAfterMs: SCHEDULED_STALE_AFTER_MS,
      })
    : "forbidden";

  /*
   * FALHA AUTORITATIVA REVOGA O CACHE (como a caixa antiga fazia). Com 403 ou
   * erro que nao e de rede, a lista guardada deixa de ser aceitavel: um
   * ticket ja recusado, ou de quem perdeu a permissao, continuaria na fila
   * com o botao de aceitar ao lado da faixa de falha. Falha de REDE com cache
   * continua mostrando a lista, dita como passado (`stale-refetch`).
   */
  const now = revoked(nowState) ? NONE : nowRead;
  const scheduled = revoked(scheduledState) ? NONE : scheduledRead;

  return {
    now,
    scheduled,
    nowState,
    scheduledState,
    nowUpdatedAt: nowQuery.dataUpdatedAt,
    scheduledUpdatedAt: scheduledQuery.dataUpdatedAt,
    fetching: nowQuery.isFetching || scheduledQuery.isFetching,
    refetch: () => {
      void nowQuery.refetch();
      void scheduledQuery.refetch();
    },
  };
}
