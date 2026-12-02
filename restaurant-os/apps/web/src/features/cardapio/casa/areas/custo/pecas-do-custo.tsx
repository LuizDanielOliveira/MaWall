import { CircleAlert, RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";

/*
 * AS PECAS PEQUENAS DO BLOCO CUSTO E NOTA FISCAL, que a ficha, os codigos e
 * a copia usam do mesmo jeito: a leitura que nao veio (ou a gravacao que nao
 * passou), dita no lugar dela em ate 2 linhas, com "Tentar de novo" de 44
 * (a letra e a cor do erro de campo do kit, `cdf-field__error`). O "Tentar
 * de novo" nao cresce a linha; a linha com ele leva o respiro em volta do
 * alvo (`cda-cus-erro--tentar`, custo.css). A frase longa quebra ao lado do
 * icone, e o botao desce para uma fileira propria, com o vao que o alvo pede.
 * Comentario sem acento (catraca de i18n).
 */

export function FalhaNoLugar({ texto, aoTentar }: { texto: string; aoTentar?: (() => void) | null }) {
  const { t } = useTranslation();
  return (
    <p className={aoTentar ? "cdf-field__error cda-cus-erro cda-cus-erro--tentar" : "cdf-field__error cda-cus-erro"} role="alert">
      <CircleAlert size={16} aria-hidden="true" />
      <span>{texto}</span>
      {aoTentar ? (
        <button type="button" className="cdf-field__retry" onClick={aoTentar}>
          <RefreshCw size={16} aria-hidden="true" />
          {t("cardapio.casa.comum.tentarDeNovo")}
        </button>
      ) : null}
    </p>
  );
}
