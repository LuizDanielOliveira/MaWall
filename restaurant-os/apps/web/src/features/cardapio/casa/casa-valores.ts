import { useSyncExternalStore } from "react";
import type { Product } from "../../../lib/api";
import type { CasaBlocoId, CasaContexto, CasaTexto } from "./casa-contexto";
import { assinarPrecosConhecidos, valorCanais, versaoDosPrecosConhecidos } from "./areas/canais/valor-canais";
import { valorComplementos } from "./areas/complementos/valor-complementos";
import { valorCusto } from "./areas/custo/valor-custo";
import { valorNome } from "./areas/produto/valor-nome";
import { valorPreparo } from "./areas/produto/valor-preparo";

/*
 * O VALOR DE CADA PARTE EM "PARTES DESTE PRODUTO" (conceito 4.3): uma conta
 * pura por bloco do registro ("R$ 59,90", "iFood igual a loja", "margem 68%").
 * So a pagina do produto le; por isso mora fora do registro (que esta na
 * abertura da casa) e baixa com a pagina, pelo import do produto aberto. E a
 * metade sob demanda do registro: como ele, e o unico ponto fora de areas/
 * que importa as contas das areas.
 *   - `useVersaoDosValores`: o preco de canal so e conhecido depois que a area
 *     de Canais o le (por gesto, nunca ao abrir); quem desenha as partes assina
 *     a versao e se desenha de novo quando ele chega.
 * Comentario sem acento (catraca de i18n).
 */

export type CasaValorDaParte = (produto: Product, ctx: CasaContexto) => CasaTexto | null;

export const VALOR_DA_PARTE: Readonly<Record<CasaBlocoId, CasaValorDaParte>> = {
  nome: valorNome,
  complementos: valorComplementos,
  preparo: valorPreparo,
  canais: valorCanais,
  custo: valorCusto,
};

/** Muda quando chega um preco de canal: quem le os valores se desenha de novo. */
export function useVersaoDosValores(): number {
  return useSyncExternalStore(assinarPrecosConhecidos, versaoDosPrecosConhecidos, versaoDosPrecosConhecidos);
}
