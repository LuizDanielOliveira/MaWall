import type { Product } from "../../../../../lib/api";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import type { CasaContexto, CasaTexto } from "../../casa-contexto";

/*
 * O valor da parte "Complementos" na lista "Partes deste produto" (plano 2.4):
 * "sabores e borda" na pizza, o nome do grupo quando ha um so, "3 grupos"
 * quando ha varios, "nenhuma escolha" sem grupo ligado. So os grupos ligados
 * e ligados (o desligado some da loja). Puro e pequeno: mora no pedaco
 * principal (a lista de partes aparece antes de o bloco baixar), por isso nao
 * importa nada da area alem dos tipos.
 * Comentario sem acento (catraca de i18n).
 */

const DE_BORDA = /\b(borda|bordas|massa|massas)\b/i;

export function valorComplementos(produto: Product, ctx: CasaContexto): CasaTexto | null {
  const grupos = (produto.modifierGroups ?? []).flatMap((vinculo) => {
    const grupo = ctx.data.groupsById.get(vinculo.modifierGroup?.id ?? vinculo.modifierGroupId);
    return grupo && grupo.isActive ? [grupo] : [];
  });
  if (!grupos.length) return { key: "cardapio.casa.complementos.valor.nenhum" };
  const sabores = grupos.filter((grupo) => isFlavorGroup(grupo));
  const outros = grupos.filter((grupo) => !isFlavorGroup(grupo) && grupo.builderRole !== "SIZE");
  if (sabores.length) {
    if (!outros.length) return { key: "cardapio.casa.complementos.valor.sabores" };
    if (outros.length === 1 && DE_BORDA.test(outros[0].name)) return { key: "cardapio.casa.complementos.valor.saboresEBorda" };
    return { key: "cardapio.casa.complementos.valor.saboresEMais", params: { count: outros.length } };
  }
  if (grupos.length === 1) return { key: "cardapio.casa.complementos.valor.um", params: { nome: grupos[0].name } };
  return { key: "cardapio.casa.complementos.valor.grupos", params: { count: grupos.length } };
}
