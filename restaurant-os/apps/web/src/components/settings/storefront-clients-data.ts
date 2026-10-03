import { useQuery, useQueryClient } from "@tanstack/react-query";
import type {
  CouponRefusals,
  CouponSummary,
  StorefrontBanner,
  StorefrontStory,
} from "../../lib/api";
import { storefrontAdminApi as admin } from "../../lib/storefront-admin-api";
import { useStorefrontCommand } from "./storefront-admin-command";

/*
 * AS LEITURAS E GESTOS DE REDE DA AREA CLIENTES E DA PREVIA (Agente C, R2).
 *
 * Moram AQUI, ao lado dos blocos antigos, e nao dentro de `storefront/`, por
 * um motivo de teste que vale registrar: o painel inteiro e montado nos testes
 * de comportamento com o cliente administrativo DUBLADO pelo especificador
 * exato `../../lib/storefront-admin-api` (o caminho de quem mora nesta
 * pasta). Um `import` do mesmo modulo a partir de `storefront/**` teria outro
 * especificador, escaparia do duble e arrastaria `lib/api` de verdade (que le
 * `import.meta.env`) para dentro do teste. Toda chamada nova da area passa por
 * este arquivo — e ele cai no mesmo chunk preguicoso da aba.
 */

/**
 * Recusas reais de UM cupom (contrato c4): contadas pelo servidor por cupom,
 * nunca por cliente, numa janela de dias. Sob demanda (`enabled`), sem cache
 * longo: o numero muda a cada pedido recusado.
 */
export function useCouponRefusals(
  token: string | null,
  couponId: string | null,
  enabled: boolean,
  days = 7,
) {
  const { identity } = useStorefrontCommand(token);
  return useQuery<CouponRefusals>({
    queryKey: ["storefront-coupon-refusals", identity, couponId, days],
    queryFn: ({ signal }) =>
      admin.couponRefusals(token as string, couponId as string, days, {
        signal,
      }),
    enabled: enabled && Boolean(token && couponId),
    staleTime: 30_000,
    retry: false,
  });
}

/**
 * TROCAR O PRESENTE DE BOAS-VINDAS. O servidor aceita UM boas-vindas ativo por
 * filial (indice parcial `Coupon_one_welcome_per_branch_key`) e recusa ligar
 * o segundo com 409 — entao a troca e em dois gestos, na ordem que nunca deixa
 * dois ligados: desmarca o atual, marca o novo. Se o segundo falhar, a loja
 * fica sem presente (o pop-up some) e a tela diz isso com a frase do servidor,
 * em vez de fingir que nada mudou.
 */
export function useWelcomeSwap(token: string | null) {
  const command = useStorefrontCommand(token);
  const client = useQueryClient();
  async function swap(
    current: CouponSummary | null,
    next: CouponSummary,
  ): Promise<"done" | "failed" | "halfway"> {
    if (current && current.id !== next.id) {
      const cleared = await command.run(
        `welcome:clear:${current.id}`,
        (token, options) =>
          admin.updateCoupon(token, current.id, { isWelcome: false }, options),
      );
      if (!cleared) return "failed";
    }
    const set = await command.run(`welcome:set:${next.id}`, (token, options) =>
      admin.updateCoupon(token, next.id, { isWelcome: true }, options),
    );
    void client.invalidateQueries({ queryKey: ["storefront-coupons"] });
    void client.invalidateQueries({ queryKey: ["storefront-v5-published"] });
    if (!set) return current && current.id !== next.id ? "halfway" : "failed";
    return "done";
  }
  return { swap, busy: command.busy, error: command.error };
}

/**
 * O resumo das avaliacoes para o cartao do quadro (nota, quantidade e as
 * etiquetas mais citadas). A mesma chave do bloco de Avaliacoes: abrir o
 * painel depois nao refaz a leitura.
 */
export function useReviewSummary(token: string | null, enabled: boolean) {
  const { identity } = useStorefrontCommand(token);
  return useQuery({
    queryKey: ["storefront-admin", identity, "review-summary"],
    queryFn: ({ signal }) => admin.reviewsSummary(token as string, { signal }),
    enabled: enabled && Boolean(token),
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Banners e stories que a LOJA mostraria — para a previa da primeira vez,
 * quando a loja ainda nao esta no ar e a leitura publica nao existe. A chave e
 * a mesma do bloco de campanhas (Agente B): abrir os dois nao custa duas idas
 * a rede. Com a loja no ar, a previa usa o payload publicado (o que o cliente
 * ve de verdade) e esta leitura nem roda.
 */
export function usePreviewCampaigns(
  token: string | null,
  identity: string,
  enabled: boolean,
) {
  const banners = useQuery<StorefrontBanner[]>({
    queryKey: ["storefront-admin", identity, "banners"],
    queryFn: ({ signal }) => admin.banners(token as string, { signal }),
    enabled: enabled && Boolean(token),
    staleTime: 60_000,
    retry: false,
  });
  const stories = useQuery<StorefrontStory[]>({
    queryKey: ["storefront-admin", identity, "stories"],
    queryFn: ({ signal }) => admin.stories(token as string, { signal }),
    enabled: enabled && Boolean(token),
    staleTime: 60_000,
    retry: false,
  });
  return { banners: banners.data, stories: stories.data };
}
