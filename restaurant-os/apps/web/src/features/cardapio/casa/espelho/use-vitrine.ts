import { useMemo } from "react";
import { MAIN_STORE_ID } from "../../../../lib/brand-lens";
import type { CardapioData } from "../../hooks/use-cardapio-data";
import { montarVitrine, type Vitrine } from "./espelho-vitrine";
import { useNomesSemCategoria } from "./use-textos-do-espelho";

/*
 * A VITRINE DA LOJA QUE O ESPELHO MOSTRA, a partir do dado real do Cardapio
 * (`useCardapioData`: as mesmas consultas e a mesma invalidacao em tempo
 * real). `loja` segue a lente do painel: `null` (todas as lojas) e
 * `MAIN_STORE_ID` mostram a loja principal; qualquer outro id, a da marca.
 * Usa TODOS os produtos e categorias da filial (e nao o recorte da lente),
 * porque e assim que o servidor monta a loja de uma marca.
 * Comentario sem acento (catraca de i18n).
 */
export function useVitrine(data: Pick<CardapioData, "allProducts" | "allCategories" | "groupsById" | "stations">, loja: string | null): Vitrine {
  const nomes = useNomesSemCategoria();
  const marca = loja && loja !== MAIN_STORE_ID ? loja : null;
  const { allProducts, allCategories, groupsById, stations } = data;
  return useMemo(
    () =>
      montarVitrine({
        produtos: allProducts,
        categorias: allCategories,
        gruposPorId: groupsById,
        pracas: stations,
        marca,
        nomes,
        agora: Date.now(),
      }),
    [allProducts, allCategories, groupsById, stations, marca, nomes],
  );
}
