import { useState } from "react";
import { useTranslation } from "react-i18next";
import type { Modifier } from "../../../../../lib/api";

/*
 * Os ganchos da foto do sabor, fora do arquivo do componente (fast refresh):
 * a fase do envio e o que a 2a linha do celular diz ao lado da miniatura.
 * Comentario sem acento (catraca de i18n).
 */

/**
 * A fase do envio da foto do sabor ("Enviando 42%"), ou null sem envio.
 * `aoEnvio` vai para a `FotoDoSabor` da linha. Na grade do computador a fase
 * entra no lugar do selo da faixa.
 */
export function useFaseDaFoto(): { fase: string | null; aoEnvio: (fase: string | null) => void } {
  const [fase, setFase] = useState<string | null>(null);
  return { fase, aoEnvio: setFase };
}

/**
 * O que a 2a linha do CELULAR diz ao lado da miniatura de 44 (regua unica
 * 4.5): a fase do envio, ou "Por foto" quando a miniatura vazia e botao (pode
 * editar); com foto, nada. O rotulo e so texto: o controle (44, com teclado)
 * e o botao da miniatura. A grade do computador nao escreve o "Por foto"
 * (decisao 2 do dono): ela usa so a fase (`useFaseDaFoto`).
 */
export function useAoLadoDaFoto(
  celula: { opcao: Pick<Modifier, "imageUrl"> } | null,
  editar: boolean,
): { aoLado: string | null; aoEnvio: (fase: string | null) => void } {
  const { t } = useTranslation();
  const { fase, aoEnvio } = useFaseDaFoto();
  const vazia = Boolean(celula && editar && !celula.opcao.imageUrl);
  return { aoLado: fase ?? (vazia ? t("cardapio.casa.comum.foto.por") : null), aoEnvio };
}
