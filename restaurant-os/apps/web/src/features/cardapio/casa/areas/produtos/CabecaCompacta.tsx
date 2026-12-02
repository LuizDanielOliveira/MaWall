import { useState } from "react";
import { useTranslation } from "react-i18next";
import { PainelPreso } from "../../pecas/PainelPreso";
import { IndiceDeProdutos } from "./IndiceDeProdutos";
import type { FolhaDaLista } from "./filtros";

/*
 * A CABECA COMPACTA (conceito 4.2, "A 1366 com a coluna recolhida"): abaixo de
 * 1124 de palco o indice sai e o nome no cabecalho da folha vira o botao
 * "Pizzas Tradicionais", com o painel preso de todas as folhas e, no topo
 * dele, o segmentado "Categorias | Pracas" (o mesmo indice). A folha desenha
 * o nome e este botao; a consulta de conteiner mostra um ou outro.
 * Comentario sem acento (catraca de i18n).
 */

export type CabecaCompactaProps = {
  nome: string;
  folhas: readonly FolhaDaLista[];
  posicoes: ReadonlyMap<string, number>;
  aVista: string | null;
  aoIr: (folha: FolhaDaLista) => void;
};

export function CabecaCompacta({ nome, folhas, posicoes, aVista, aoIr }: CabecaCompactaProps) {
  const { t } = useTranslation();
  const [ancora, setAncora] = useState<HTMLElement | null>(null);
  return (
    <>
      <button
        type="button"
        className="cda-pro-compacta"
        data-inv="G2"
        aria-expanded={ancora !== null}
        aria-haspopup="dialog"
        onClick={(evento) => setAncora(ancora ? null : evento.currentTarget)}
      >
        {t("cardapio.casa.produtos.folha.trocar", { nome })}
      </button>
      <PainelPreso ancora={ancora} aberto={ancora !== null} aoFechar={() => setAncora(null)} variante="cartao" rotulo={t("cardapio.casa.produtos.indice.rotulo")}>
        <IndiceDeProdutos
          folhas={folhas}
          posicoes={posicoes}
          aVista={aVista}
          noPainel
          aoIr={(folha) => {
            setAncora(null);
            aoIr(folha);
          }}
        />
      </PainelPreso>
    </>
  );
}
