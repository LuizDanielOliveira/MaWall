import { Maximize2, PanelRightClose, Smartphone, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Button } from "../../../../ui/components/Button";
import type { CasaLargura } from "../casa-contexto";

/*
 * AS ACOES DA CABECA DA COLUNA (conceito 3.4 e 4.9). A cabeca tem 44: o
 * titulo em Space Grotesk 16/700 com a dica embaixo (`CasaPrevia`) e, a
 * direita, os botoes de 44 (regua unica: icone de 20 no botao so de icone,
 * 16 junto do texto "Fechar"):
 *   - "Ver maior" (`Maximize2`) com o celular inteiro, ou "Ver o celular
 *     inteiro" com o recorte: os dois abrem a camada sobre o palco e a coluna;
 *     so com a Loja a vista (balcao, comanda e ficha ja estao em tamanho real);
 *   - "Recolher" (`PanelRightClose`) com conteiner de 1120 a 1239;
 *   - "Fechar" na folha (conteiner abaixo de 1120).
 * Botoes so de icone levam o nome no `aria-label` e no `title`. A caixa
 * `cdm-cabeca` guarda os 44 mesmo sem botao nenhum (a comanda, o balcao e a
 * ficha na janela larga): a cabeca nao cai para 36 e o objeto nao pula.
 * Comentario sem acento (catraca de i18n).
 */

export function CabecaDaColuna({
  faixa,
  celular,
  aoVerMaior,
  aoRecolher,
  aoFechar,
}: {
  faixa: CasaLargura;
  /** Como o celular aparece na coluna (null: o objeto a vista nao e a Loja). */
  celular: "inteiro" | "recorte" | null;
  aoVerMaior: () => void;
  aoRecolher: () => void;
  aoFechar: () => void;
}) {
  const { t } = useTranslation();
  const verMaior = celular === "inteiro" ? t("cardapio.casa.coluna.acao.verMaior") : t("cardapio.casa.coluna.acao.verInteiro");
  return (
    <span className="cdm-cabeca">
      {celular ? (
        <Button
          variant="ghost"
          className="cdm-icone"
          aria-label={verMaior}
          title={verMaior}
          aria-haspopup="dialog"
          iconLeft={celular === "inteiro" ? <Maximize2 size={20} aria-hidden="true" /> : <Smartphone size={20} aria-hidden="true" />}
          onClick={aoVerMaior}
        />
      ) : null}
      {faixa === "media" ? (
        <Button
          variant="ghost"
          className="cdm-icone"
          aria-label={t("cardapio.casa.coluna.acao.recolher")}
          title={t("cardapio.casa.coluna.acao.recolher")}
          iconLeft={<PanelRightClose size={20} aria-hidden="true" />}
          onClick={aoRecolher}
        />
      ) : null}
      {faixa === "tablet" ? (
        <Button variant="ghost" iconLeft={<X size={16} aria-hidden="true" />} onClick={aoFechar}>
          {t("cardapio.casa.coluna.acao.fechar")}
        </Button>
      ) : null}
    </span>
  );
}
