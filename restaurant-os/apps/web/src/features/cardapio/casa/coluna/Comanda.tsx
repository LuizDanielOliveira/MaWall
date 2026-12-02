import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { KitchenStation, ModifierGroup, Product } from "../../../../lib/api";
import { formatTime } from "../../../../ui/formatters";
import { movimentoContido } from "../espelho/rolagem";
import { linhasDaComanda, pracaDaComanda } from "./objeto-da-coluna";

/*
 * "COMO A COZINHA RECEBE" (conceito 3.4 e 4.9; cena 5 da conceito 11): a
 * comanda de papel, clara nos dois temas (os tokens de `.order-paper`), com a
 * fenda de 10, o serrilhado de 9 e a regua tracejada de 1,5. O produto atual
 * com as primeiras escolhas obrigatorias: a praca e a hora (mono 12, caixa
 * alta), "1x" e o nome, as duas metades, a borda, o tempo, e o carimbo da
 * praca (borda 2, mono 12/700, entreletra .18em, -7 graus). A comanda imprime
 * o nome atual do produto, e e o que a frase de baixo diz.
 * Trocar a praca ou escolher outra linha em Producao imprime de novo: o papel
 * sai da fenda em 720 e o carimbo bate 480 ms depois (so com evento: ao
 * montar, a comanda aparece parada; no leve e no reduzido, fade de 140).
 * Pedaco sob demanda (a coluna importa so o tipo das props): baixa quando a
 * coluna mostra a cozinha.
 * Comentario sem acento (catraca de i18n).
 */

export type PropsDaComanda = {
  produto: Pick<Product, "id" | "name" | "modifierGroups" | "kitchenStationId" | "preparationTimeMinutes">;
  gruposPorId: ReadonlyMap<string, ModifierGroup>;
  pracas: readonly KitchenStation[];
};

const TEXTO = {
  topo: "cardapio.casa.coluna.comanda.topo",
  item: "cardapio.casa.coluna.comanda.item",
  semPraca: "cardapio.casa.coluna.comanda.semPraca",
  nota: "cardapio.casa.coluna.comanda.nota",
} as const;

export default function Comanda({ produto, gruposPorId, pracas }: PropsDaComanda) {
  const { t } = useTranslation();
  const praca = pracaDaComanda(produto, pracas);
  const nomeDaPraca = praca?.name ?? t(TEXTO.semPraca);
  const linhas = linhasDaComanda(produto, gruposPorId);
  /* A impressao toca so quando o produto ou a praca mudam depois de montar. */
  const impressao = `${produto.id}|${praca?.id ?? ""}`;
  const vista = useRef(impressao);
  const [vez, setVez] = useState(0);
  useEffect(() => {
    if (vista.current === impressao) return;
    vista.current = impressao;
    setVez((antes) => antes + 1);
  }, [impressao]);
  const imprime = vez > 0 ? (movimentoContido() ? "seco" : "imprime") : undefined;

  return (
    <div className="cdm-cozinha">
      <div className="cdm-comanda" data-espelho="cozinha">
        {/* O papel que sai da fenda (o recorte da saida) leva a folha serrilhada
            dentro: os dois recortes nao se misturam na animacao. */}
        <div key={vez} className="cdm-comanda__papel" data-imprime={imprime}>
          <div className="cdm-comanda__folha">
            <p className="cdm-comanda__topo">{t(TEXTO.topo, { praca: nomeDaPraca, hora: formatTime(new Date()) })}</p>
            <p className="cdm-comanda__item">{t(TEXTO.item, { nome: produto.name })}</p>
            {linhas.length ? (
              <ul className="cdm-comanda__linhas">
                {linhas.map((linha, indice) => (
                  <li key={`${linha.key}-${indice}`}>{t(linha.key, linha.params)}</li>
                ))}
              </ul>
            ) : null}
            <span className="cdm-comanda__carimbo" aria-hidden="true">
              {nomeDaPraca}
            </span>
          </div>
        </div>
      </div>
      <p className="cdm-objeto__nota">{t(TEXTO.nota)}</p>
    </div>
  );
}
