import { useQuery } from "@tanstack/react-query";
import { useAuth } from "../../../../auth/use-auth";
import type {
  StorefrontBanner,
  StorefrontStory,
  StorefrontTableQrList,
} from "../../../../lib/api";
import { authorizationFingerprint } from "../../../../lib/authorization-session";
import { MAIN_STORE_ID, useBrandLens } from "../../../../lib/brand-lens";
import { storefrontAdminApi } from "../../../../lib/storefront-admin-api";
import { useStorefrontEngine } from "../engine-context";

/*
 * AS LISTAS QUE OS QUADROS MOSTRAM, NA MESMA CHAVE DOS EDITORES.
 *
 * O cartao Banners mostra as miniaturas reais e o cartao Mesas e QR as mesas
 * com e sem QR — as mesmas listas que os paineis editam. A chave e a do
 * `useStorefrontCommand` (impressao digital da autorizacao + sessao): o quadro
 * e o painel dividem o cache, entao abrir o painel nao busca de novo, e uma
 * gravacao no painel (que invalida a chave) atualiza o cartao ao fechar.
 */
function useAdminIdentity(): string {
  const { user, sessionVersion, authorizationIdentity } = useAuth();
  return [
    user ? authorizationFingerprint(user) : "",
    sessionVersion,
    authorizationIdentity,
  ].join(":");
}

export function useCampaignList(story: boolean) {
  const engine = useStorefrontEngine();
  const identity = useAdminIdentity();
  const { activeBrandId } = useBrandLens();
  return useQuery<Array<StorefrontBanner | StorefrontStory>>({
    queryKey: ["storefront-admin", identity, story ? "stories" : "banners"],
    queryFn: ({ signal }) =>
      story
        ? storefrontAdminApi.stories(engine.token as string, { signal })
        : storefrontAdminApi.banners(engine.token as string, { signal }),
    enabled: Boolean(engine.token) && engine.canManage,
    select: (list) =>
      activeBrandId
        ? list.filter(
            (item) => (item.brandId ?? MAIN_STORE_ID) === activeBrandId,
          )
        : list,
  });
}

export function useTableQrList() {
  const engine = useStorefrontEngine();
  const identity = useAdminIdentity();
  return useQuery<StorefrontTableQrList>({
    queryKey: ["storefront-admin", identity, "table-qr"],
    queryFn: ({ signal }) =>
      storefrontAdminApi.tableQrList(engine.token as string, { signal }),
    enabled: Boolean(engine.token) && engine.canViewTables,
    gcTime: 0,
  });
}
