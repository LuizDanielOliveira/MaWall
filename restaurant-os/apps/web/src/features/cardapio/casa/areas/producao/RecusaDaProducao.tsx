import { useMemo } from "react";
import { CircleAlert, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { HistoryEntry } from "../../../model/historico";
import { formatTime } from "../../../../../ui/formatters";
import { DesfazerNoLugar, type TextosDoDesfazer } from "../../pecas/DesfazerNoLugar";
import { useTextosDoDesfazer } from "../../use-gravacao";

/*
 * O RETORNO NO LUGAR de Producao (conceito 4.0 e 4.7, sem toast):
 *   - `RecusaDaProducao`: a recusa do servidor na linha ou na cabeca da
 *     praca, em R 12/700 de perigo com o circulo de 16, no mesmo flex da
 *     recusa do Custo e do campo (a frase quebra ao lado do icone), e
 *     "Tentar de novo" (o botao de 44 da casa, sem aumentar a linha: a
 *     margem negativa devolve o que passa da letra; a recusa com ele leva
 *     o respiro do alvo, `cda-prd-recusa--tentar`, producao.css);
 *   - `FraseDaProducao`: a frase do que o servidor aceitou ("Mandou 6 para
 *     Bar.") com o Desfazer da casa ao lado (arma em 300 ms, vive 5 s);
 *   - `SalvoDaProducao`: o selo do campo que gravou ("Salvo as 19:41 -
 *     Desfazer").
 * Comentario sem acento (catraca de i18n).
 */

export function RecusaDaProducao({ texto, tentar }: { texto: string; tentar: (() => void) | null }) {
  const { t } = useTranslation();
  return (
    <p className={tentar ? "cda-prd-recusa cda-prd-recusa--tentar" : "cda-prd-recusa"} role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{texto}</span>
      {tentar ? (
        <button type="button" className="cda-prd-tentar" onClick={tentar}>
          <RefreshCw size={16} aria-hidden="true" />
          {t("cardapio.casa.producao.linha.tentar")}
        </button>
      ) : null}
    </p>
  );
}

export function FraseDaProducao({ frase, entrada }: { frase: string; entrada: HistoryEntry | null }) {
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
    <p className="cda-prd-resultado" role="status">
      <span className="cda-prd-frase">{frase}</span>
      {entrada ? <DesfazerNoLugar entrada={entrada} hora={formatTime(new Date(entrada.at))} textos={textos} /> : null}
    </p>
  );
}

export function SalvoDaProducao({ nome, entrada }: { nome: string; entrada: HistoryEntry }) {
  const textos = useTextosDoDesfazer(nome);
  return <DesfazerNoLugar entrada={entrada} hora={formatTime(new Date(entrada.at))} textos={textos} />;
}
