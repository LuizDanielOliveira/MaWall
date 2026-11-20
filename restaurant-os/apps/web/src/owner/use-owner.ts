/**
 * O CONTEXTO DO APP DO DONO: o que toda aba compartilha.
 *
 * Fora de `owner-context.tsx` pela regra `react-refresh/only-export-components`
 * (arquivo de componente exporta so componente). O provedor mora la.
 *
 * Uso numa aba:
 *
 *   const { access, lens, region, money, openProduct } = useOwner();
 *   if (!access.can.sales) return null;
 *   useQuery({ queryKey: ownerKeys.channels(day, lens.brandId), ... });
 *   <button onClick={() => openProduct(id)}>...</button>
 */
import { createContext, useContext } from "react";
import type { OwnerAppAccess, OwnerTab } from "../lib/owner-app-access";
import type { OwnerLensOption } from "../lib/owner-lens";
import type { OwnerRoute } from "../lib/owner-route";
import type { OwnerRegion } from "../lib/owner-today-model";
import type { StorefrontBrand } from "../lib/api";

export type OwnerLens = {
  /** `null` = todas as marcas; `"none"` = loja principal; senao o id da marca. */
  brandId: string | null;
  /** A marca na lente (com logo), ou `null` em "Todas" e na loja principal. */
  brand: StorefrontBrand | null;
  /** Todas as marcas da filial (vazia sem `branch.manage`). */
  brands: readonly StorefrontBrand[];
  /** As opcoes do seletor: "Todas", as marcas ativas e a loja principal. */
  options: readonly OwnerLensOption[];
  /** Ha o que escolher? Sem isso o topo mostra "Todas as marcas" sem botao. */
  selectable: boolean;
  select: (brandId: string | null) => void;
  /** Nome para a tela: "Todas as marcas", "Loja principal" ou o da marca. */
  label: string;
};

export type OwnerContextValue = {
  access: OwnerAppAccess;
  user: { id: string; tenantId: string; branchId: string | null; name: string };
  /** Idioma, moeda e fuso DA FILIAL (nunca os do aparelho). */
  region: OwnerRegion;
  route: OwnerRoute;
  /** A aba aberta (sempre uma que a pessoa pode ver). */
  tab: OwnerTab;
  openTab: (tab: OwnerTab) => void;
  /** `?aviso=<id>`: abre um aviso (a folha e da onda F2). */
  openAlert: (alertId: string) => void;
  /** `?aviso=todos`: a lista de avisos (o sino). */
  openAlertList: () => void;
  /** `?produto=<id>`: abre um produto (a folha e da onda F3). */
  openProduct: (productId: string) => void;
  /** Fecha aviso/produto: volta no historico se fomos nos que abrimos. */
  closeDetail: () => void;
  lens: OwnerLens;
  /** Onde as folhas (`ui/Sheet`) se penduram: dentro do app, acima das abas. */
  sheetHost: HTMLElement | null;
  /** "R$ 4.862,50" na moeda da filial. */
  money: (cents: number) => string;
  /** "1.234" no formato da filial. */
  count: (value: number) => string;
};

export const OwnerContext = createContext<OwnerContextValue | null>(null);

export function useOwner(): OwnerContextValue {
  const value = useContext(OwnerContext);
  if (!value) throw new Error("useOwner precisa do OwnerProvider acima");
  return value;
}
