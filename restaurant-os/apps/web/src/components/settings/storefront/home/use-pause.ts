import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { api } from "../../../../lib/api";
import { operatorErrorMessage } from "../../../../lib/operator-error";
import { useStorefrontEngine } from "../engine-context";

/*
 * PAUSAR PEDIDOS PELO INICIO (D11) — o MESMO estado do painel Horarios ›
 * Pausa: a mesma rota (`PUT /v1/storefront/config/pause`, `minutes: 0`
 * reabre), a mesma chave de cache (`storefront-opening-hours`, filial) e o
 * mesmo retrato completo que o servidor devolve gravado com `setQueryData`. O
 * trilho, o heroi, o painel e a previa leem esse retrato — nenhum deles
 * costura "pausada" a partir de um clique.
 *
 * Sem aviso flutuante (regra da casa): o botao tocado diz "Pausando…" e o
 * erro aparece no proprio cartao. Uma resposta que chega depois de uma troca
 * de filial ou de sessao e descartada: ela pertence a outra identidade.
 */
export type PauseRequest = { minutes: number; reason?: string };

export function useStorePause() {
  const { t } = useTranslation();
  const engine = useStorefrontEngine();
  const queryClient = useQueryClient();
  const identity = useRef(engine.saveIdentity);
  identity.current = engine.saveIdentity;
  const [pendingMinutes, setPendingMinutes] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Trocar de filial ou de sessao apaga o erro da identidade anterior.
  useEffect(() => {
    setError(null);
    setPendingMinutes(null);
  }, [engine.saveIdentity]);

  const mutation = useMutation({
    mutationFn: async (request: PauseRequest & { identity: string }) => {
      const snapshot = await api.storefront.pause(
        engine.token as string,
        request.minutes,
        request.reason,
      );
      return { snapshot, request };
    },
    onSuccess: ({ snapshot, request }) => {
      if (request.identity !== identity.current) return;
      queryClient.setQueryData(
        ["storefront-opening-hours", engine.branchId],
        snapshot,
      );
      setError(null);
    },
    onError: (failure: unknown, request) => {
      if (request.identity !== identity.current) return;
      setError(
        operatorErrorMessage(failure, t, t("storefrontV5.home.pause.failed")),
      );
    },
    onSettled: (_result, _failure, request) => {
      if (request.identity === identity.current) setPendingMinutes(null);
    },
  });

  const blocked =
    !engine.canManage || engine.transitionBlocked || !engine.token;
  return {
    blocked,
    pending: mutation.isPending,
    /** O botao que esta gravando ("Pausando…" so nele). */
    pendingMinutes,
    error,
    run(request: PauseRequest) {
      if (blocked || mutation.isPending) return;
      setPendingMinutes(request.minutes);
      mutation.mutate({ ...request, identity: engine.saveIdentity });
    },
  };
}
