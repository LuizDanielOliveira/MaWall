import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { GuidedRecipeDialog } from "../../../../../components/inventory/GuidedRecipeDialog";
import { trapTabKey } from "../../../../../lib/focus-trap";
import { DialogPresence } from "../../../../../ui/dialog-presence";
import { useCasa } from "../../casa-contexto";
import "../../../../../components/inventory/menu-stock-diagnosis.css";

/*
 * "MONTAR A FICHA PASSO A PASSO" (conceito 5.2; INVENTARIO E4): o cadastro
 * guiado de hoje, o mesmo do diagnostico Cardapio x estoque do Estoque
 * (`GuidedRecipeDialog`), com a folha dele. Chega sob demanda (este pedaco e
 * o texto do estoque so baixam no toque) e e o miolo de antes, declarado: a
 * pele dele e a do Estoque, nao a dos campos da casa. O salvar dele passa por
 * `gravacao.acompanhar`: o selo da casa diz "Salvando..." e a saida espera.
 *
 * Mora num portal no body, como toda camada da casa (plano 5, "Tema e
 * portal": `data-ui-version="2"` e `data-ui-scope="portal"`): o veu dele e
 * `position: fixed; inset: 0`, e dentro do produto ele ficaria preso aos
 * conteineres de tamanho (`container: ... / inline-size`) e ao `overflow`
 * do editor, do tamanho do bloco, com o "< Produtos" e o "Proximo" a vista e
 * clicaveis por fora. No body ele cobre a janela inteira, como no Estoque.
 * Fora da casa, o foco entra nele ao abrir (o Tab sozinho passaria antes
 * pela casa coberta) e fica preso nele (`trapTabKey`); ao fechar, a ficha
 * devolve o foco a quem abriu. As duas regras que ele pega do Estoque
 * (o paginador e a medida do texto) estao em custo.css.
 * Comentario sem acento (catraca de i18n).
 */

export type PassoAPassoProps = {
  aberto: boolean;
  token: string | null;
  produto: { id: string; name: string };
  /** Os canais que publicam o produto (o aviso de que, sem ficha, a venda por eles nao baixa estoque). */
  canais: string[];
  aoFechar: () => void;
};

export default function PassoAPasso({ aberto, token, produto, canais, aoFechar }: PassoAPassoProps) {
  const { acompanhar } = useCasa().gravacao;
  const folha = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!aberto) return;
    folha.current?.querySelector<HTMLElement>(".grd__card button, .grd__card input")?.focus();
  }, [aberto]);
  if (typeof document === "undefined") return null;
  return (
    <DialogPresence>
      {aberto
        ? createPortal(
            <div ref={folha} className="cda-cus-passo-folha" data-ui-version="2" data-ui-scope="portal" onKeyDown={trapTabKey}>
              <GuidedRecipeDialog token={token} product={{ productId: produto.id, name: produto.name, channels: canais }} onClose={aoFechar} trackSave={acompanhar} />
            </div>,
            document.body,
          )
        : null}
    </DialogPresence>
  );
}
