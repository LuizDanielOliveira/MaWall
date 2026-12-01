import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../../../../auth/use-auth";
import type { StorefrontBanner } from "../../../../../lib/api";
import { authorizationFingerprint } from "../../../../../lib/authorization-session";
import { storefrontAdminApi } from "../../../../../lib/storefront-admin-api";
import { useCasa } from "../../casa-contexto";
import { useConfigDaLoja } from "../../casa-dados";

/*
 * OS DESTAQUES DA LOJA QUE APONTAM O PRODUTO (conceito 4.3, "Tirar, com o
 * produto em banner ou em 'Peca tambem'"): os banners (a MESMA chave do
 * quadro e do editor de campanhas da Loja publica, `board-data.ts`, para os
 * dois dividirem cache) e o "Peca tambem" da configuracao da loja. So com
 * branch.manage (a rota pede; sem ela a pergunta nao ganha a linha a mais) e
 * so quando a pergunta abre (`ligado`): abrir o produto nao le nada disso.
 * Comentario sem acento (catraca de i18n).
 */

export type DestaquesDaLoja = { banners: readonly StorefrontBanner[]; pecaTambem: readonly string[] };

export function useDestaquesDaLoja(ligado: boolean): DestaquesDaLoja | null {
  const { token, user, sessionVersion, authorizationIdentity } = useAuth();
  const { pode } = useCasa();
  const config = useConfigDaLoja();
  const lerAgora = ligado && Boolean(token) && pode.marcas;
  const identidade = [user ? authorizationFingerprint(user) : "", sessionVersion, authorizationIdentity].join(":");
  const consulta = useQuery<StorefrontBanner[]>({
    queryKey: ["storefront-admin", identidade, "banners"],
    queryFn: ({ signal }) => storefrontAdminApi.banners(token as string, { signal }),
    enabled: lerAgora,
    staleTime: 60_000,
    retry: false,
  });
  if (!lerAgora || !consulta.data) return null;
  return { banners: consulta.data, pecaTambem: config?.upsellProductIds ?? [] };
}
