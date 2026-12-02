import { useEffect, useMemo } from "react";
import type { Modifier, ModifierGroup } from "../../../../../lib/api";
import { isFlavorGroup } from "../../../../../components/menu/flavor-matrix";
import { useCasa } from "../../casa-contexto";
import { useFotoDaOpcao } from "../../use-gravacao";
import { FotoDoSabor } from "./CelulaDoSabor";
import { saborNaFamilia } from "./use-sabores";

/*
 * O "TENTAR DE NOVO" DA PERGUNTA DE SAIDA PARA A FOTO DE UMA OPCAO QUE NAO
 * SUBIU (falha "foto:opcao:GRUPO:OPCAO"), com a area fechada. Vem sob demanda:
 * so carrega quando ha a falha (a abertura da casa nao paga por ele). Nao
 * desenha nada.
 *   - Opcao comum: o envio de sempre (`useFotoDaOpcao`) sobe de novo o
 *     arquivo guardado, ou grava a foto que subiu, na opcao.
 *   - Sabor: a foto vale em todas as listas da familia em que o sabor esta
 *     (conceito 4.4), num lote so, como a foto no lugar (`FotoDoSabor`). A
 *     familia e a da loja que usa a lista (`saborNaFamilia`): a foto nunca vai
 *     ao sabor de mesmo nome de outra marca.
 * Comentario sem acento (catraca de i18n).
 */

type ReenvioProps = { chave: string; grupo: ModifierGroup; opcao: Modifier };

function ReenvioDaOpcao({ chave, grupo, opcao }: ReenvioProps) {
  const { tentar } = useFotoDaOpcao(grupo, opcao);
  const registrar = useCasa().gravacao.registrarTentativa;
  useEffect(() => registrar(chave, tentar), [registrar, chave, tentar]);
  return null;
}

function ReenvioDoSabor(props: ReenvioProps) {
  const { lens, allProducts, allCategories, groupsById } = useCasa().data;
  const grupoId = props.grupo.id;
  const opcaoId = props.opcao.id;
  const alvo = useMemo(
    () => saborNaFamilia({ lens, allProducts, allCategories, groupsById }, grupoId, opcaoId),
    [lens, allProducts, allCategories, groupsById, grupoId, opcaoId],
  );
  if (!alvo) return <ReenvioDaOpcao {...props} />;
  return <FotoDoSabor celula={alvo.celula} linha={alvo.linha} familia={alvo.familia} nome={alvo.linha.name} editar={false} soTentar={props.chave} />;
}

export default function ReenvioDaFotoDaOpcao(props: ReenvioProps) {
  return isFlavorGroup(props.grupo) ? <ReenvioDoSabor {...props} /> : <ReenvioDaOpcao {...props} />;
}
