import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../../../auth/use-auth";
import { api, type MercadoPagoAccountStatus } from "../../../../lib/api";
import { useStorefrontEngine } from "../engine-context";

/*
 * A CONTA QUE RECEBE (S5), SO LEITURA — o mesmo retrato da aba Recebimento
 * (`GET /payments/accounts/mercadopago`, permissao `settings.view`).
 *
 * Nada aqui grava nem toca o caminho do dinheiro: vincular, renovar e
 * desvincular continuam na aba Recebimento, com a permissao e o MFA dela.
 * Sem `settings.view` a consulta NAO sai (e o painel diz onde ver), em vez
 * de pintar um 403 como "nao vinculada" — o que seria mentir sobre a conta.
 *
 * A chave leva a filial: o mesmo painel aberto em outra filial nunca mostra
 * a conta da anterior.
 */
export type MercadoPagoReading =
  | { kind: "denied" }
  | { kind: "loading" }
  | { kind: "failed"; retry: () => void }
  | { kind: "ready"; status: MercadoPagoAccountStatus };

export function useMercadoPagoAccount(): MercadoPagoReading {
  const engine = useStorefrontEngine();
  const { user } = useAuth();
  const allowed = user?.permissions.includes("settings.view") === true;
  const query = useQuery({
    queryKey: ["storefront-v5-mp-account", engine.branchId],
    queryFn: () => api.paymentAccount.mercadoPagoStatus(engine.token as string),
    enabled: Boolean(engine.token) && allowed && !engine.transitionBlocked,
    staleTime: 60_000,
    retry: false,
  });
  if (!allowed) return { kind: "denied" };
  if (query.isError)
    return { kind: "failed", retry: () => void query.refetch() };
  if (!query.data) return { kind: "loading" };
  return { kind: "ready", status: query.data };
}

/**
 * O PAGBANK PRONTO PARA CARTAO — a segunda conta (Connect). Com ele pronto o
 * cartao tambem sai na loja, mesmo sem Mercado Pago (o roteador da API cobra
 * pela conta que esta pronta). Mesmo cuidado de permissao do Mercado Pago.
 */
export function usePagBankCardReady(): boolean {
  const engine = useStorefrontEngine();
  const { user } = useAuth();
  const allowed = user?.permissions.includes("settings.view") === true;
  const query = useQuery({
    queryKey: ["storefront-v5-pagbank-account", engine.branchId],
    queryFn: () => api.paymentAccount.pagBankStatus(engine.token as string),
    enabled: Boolean(engine.token) && allowed && !engine.transitionBlocked,
    staleTime: 60_000,
    retry: false,
  });
  const s = query.data;
  return Boolean(
    s && s.linked && s.state === "ACTIVE" && s.cardReady && s.identityReady,
  );
}

/** Vinculada de verdade: cobra agora (`linked`), nao "existe uma linha". */
export function mpLinked(status: MercadoPagoAccountStatus): boolean {
  return status.linked && status.state === "ACTIVE";
}
