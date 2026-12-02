import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import type { Product } from "../../../../../lib/api";
import { SegundaOnda } from "../../pecas/SegundaOnda";
import { CodigoECusto } from "./CodigoECusto";
import { CodigosFiscais } from "./CodigosFiscais";
import { CopiarDaOriginal } from "./CopiarDaOriginal";
import { FichaTecnica } from "./FichaTecnica";
import { useAVista, useFocoQueSobrevive } from "./use-custo";
import "./custo.css";

/*
 * O BLOCO CUSTO E NOTA FISCAL do produto aberto (conceito 5.2, "O que so o
 * restaurante ve?"). So o corpo: a cabeca que gruda (o olho e a pergunta) e
 * da pagina do produto, que desenha a mesma cabeca para os cinco blocos. Em
 * ordem:
 *   - na copia desta visita, "A copia nao leva ficha tecnica nem codigos
 *     fiscais. Copiar da original";
 *   - Codigo (SKU) e Custo, que gravam sozinhos, com a margem por venda;
 *   - a Ficha tecnica, que so vale com "Salvar ficha";
 *   - os Codigos fiscais, que so valem com "Salvar codigos";
 *   - no prototipo, o lugar de "Excluir de vez" no produto fora do cardapio.
 * A ficha e os codigos so leem o servidor quando o bloco chega perto da tela
 * (sob demanda): abrir o produto nao custa as duas leituras. Mudar a largura
 * da janela troca a arvore do produto e remonta o bloco: os rascunhos voltam
 * da casa e o campo que tinha o foco o recebe de volta (plano 2.3).
 *
 * A DECISAO DE PELE (plano 3, P8; risco R5), anotada: repintar o painel de
 * antes da ficha (`ProductRecipePanel`, 151 linhas, sobre substrate.css) e o
 * do fiscal (`ProductFiscalPanel` 418 + `FiscalCodeFields` 238, sobre
 * fiscal.css) nao chegava: os textos deles nao sao os da conceito, o botao
 * fica desligado enquanto grava, a escolha do insumo e um seletor nativo e a
 * regua de letra legada (8 a 10 px) mora em classes que a casa nao pode
 * pintar sem passar de 120 linhas. Tela nova sobre as mesmas rotas e as
 * mesmas contas (`inventory-quantity.ts`, `fiscal-view.ts`, `fiscal-api.ts`):
 * FichaTecnica.tsx, CodigosFiscais.tsx e regras-do-custo.ts. O cadastro
 * guiado (`GuidedRecipeDialog`) entra como e, sob demanda: miolo de antes
 * declarado.
 * Comentario sem acento (catraca de i18n).
 */
export default function BlocoCustoENota({ produto }: { produto: Product }) {
  const { t } = useTranslation();
  const [olhar, aVista] = useAVista<HTMLDivElement>();
  const raiz = useRef<HTMLDivElement | null>(null);
  const prender = useCallback(
    (no: HTMLDivElement | null) => {
      raiz.current = no;
      olhar(no);
    },
    [olhar],
  );
  useFocoQueSobrevive(raiz, produto.id);
  return (
    <div ref={prender} className="cda-cus-bloco" data-produto={produto.id}>
      <CopiarDaOriginal produto={produto} />
      <CodigoECusto produto={produto} />
      <FichaTecnica produto={produto} aVista={aVista} />
      <CodigosFiscais produto={produto} aVista={aVista} />
      {!produto.isActive ? <SegundaOnda rotulo={t("cardapio.casa.custo.excluirDeVez")} selo={t("cardapio.casa.comum.segundaOnda")} /> : null}
    </div>
  );
}
