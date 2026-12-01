import { useMemo } from "react";
import { CircleAlert, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { HistoryEntry } from "../../../model/historico";
import { formatTime } from "../../../../../ui/formatters";
import { nomeCurto } from "../../coluna/alcance";
import { DesfazerNoLugar, type TextosDoDesfazer } from "../../pecas/DesfazerNoLugar";
import { useTextosDoCampo, useTextosDoDesfazer } from "../../use-gravacao";
import type { SaidaDaLente } from "./use-categorias";

/*
 * O RETORNO NO LUGAR de Categorias (conceito 4.0 e 4.6, sem toast):
 *   - `FraseComDesfazer`: a frase do que o servidor aceitou ("Desligou
 *     Bebidas. No iFood, os 4 continuam a venda."), em M 12/600 suave, com
 *     o Desfazer da casa ao lado, que arma em 300 ms e vive 5 s com o pavio;
 *     o nome vai curto (`nomeCurto`, o mesmo da coluna);
 *   - `SalvoComDesfazer`: o selo do campo que gravou ("Salvo as 19:41 -
 *     Desfazer"), o de todo campo da casa;
 *   - `RecusaNoLugar`: a recusa do servidor na mesma linha, em R 12/700 de
 *     perigo com o circulo de 16 (como a de Canais e a do campo), com
 *     "Tentar de novo" (o botao de 44 da casa, sem aumentar a linha: as
 *     margens negativas devolvem o que passa da letra);
 *   - `FaixaDaLente`: o resultado e a recusa de tirar a categoria da loja que
 *     a lente mostra, no topo da lista (a linha ja saiu dela).
 * A entrada do Desfazer e a do historico que nasceu depois do pedido e casa
 * com ele (`entradaDepoisDe` e `loteDepoisDe`, em ordem.ts): nunca a de
 * outra gravacao.
 * Comentario sem acento (catraca de i18n).
 */

export function FraseComDesfazer({ frase, entrada }: { frase: string; entrada: HistoryEntry | null }) {
  const { t } = useTranslation();
  const textos = useMemo<TextosDoDesfazer>(
    () => ({
      salvoAs: () => "",
      desfazer: t("cardapio.casa.comum.desfazer"),
      desfazerEm: (segundos: number) => t("cardapio.casa.comum.desfazerEm", { segundos }),
      separador: t("cardapio.casa.comum.separador"),
    }),
    [t],
  );
  return (
    <>
      <span className="cda-cat-frase">{frase}</span>
      {entrada ? <DesfazerNoLugar entrada={entrada} hora={formatTime(new Date(entrada.at))} textos={textos} /> : null}
    </>
  );
}

/** "Salvo as 19:41 - Desfazer" no selo do campo que gravou. */
export function SalvoComDesfazer({ nome, entrada }: { nome: string; entrada: HistoryEntry }) {
  const textos = useTextosDoDesfazer(nome);
  return <DesfazerNoLugar entrada={entrada} hora={formatTime(new Date(entrada.at))} textos={textos} />;
}

/** A recusa do servidor no lugar, com "Tentar de novo" quando mandar de novo pode dar certo. */
export function RecusaNoLugar({ texto, tentar, classe }: { texto: string; tentar: (() => void) | null; classe: string }) {
  const { t } = useTranslation();
  return (
    <p className={classe} role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{texto}</span>
      {tentar ? (
        <button type="button" className="cda-cat-tentar" onClick={tentar}>
          <RefreshCw size={16} aria-hidden="true" />
          {t("cardapio.casa.categorias.linha.tentar")}
        </button>
      ) : null}
    </p>
  );
}

/**
 * A SAIDA DA LENTE no topo da lista: "A categoria Pizzas Doces nao aparece
 * mais na Dom Vitorio." com o Desfazer da entrada, ou a recusa ("continua na
 * Dom Vitorio") com "Tentar de novo". Gravando, nada (o selo do resumo diz
 * "Salvando"); sem pedido, nada.
 */
export function FaixaDaLente({ saida }: { saida: SaidaDaLente }) {
  const { t } = useTranslation();
  const textos = useTextosDoCampo();
  const { pedido, gravacao, entrada, tentar } = saida;
  if (!pedido || !gravacao) return null;
  const nome = nomeCurto(pedido.categoria.name);
  if (gravacao.estado === "salvo") {
    return (
      <p className="cda-cat-resultado cda-cat-lente">
        <FraseComDesfazer frase={t("cardapio.casa.categorias.aberta.saiuDaLente", { nome, loja: pedido.loja })} entrada={entrada} />
      </p>
    );
  }
  if (gravacao.estado === "erro") {
    const motivo = gravacao.mensagem ?? textos.naoSalvo;
    return <RecusaNoLugar classe="cda-cat-recusa cda-cat-lente" texto={t("cardapio.casa.categorias.aberta.naoSaiuDaLente", { nome, loja: pedido.loja, motivo })} tentar={tentar} />;
  }
  return null;
}
